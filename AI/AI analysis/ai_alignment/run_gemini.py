#!/usr/bin/env python3
"""Batch-run Gemini alignment over prepared prompts or uploaded admin docs."""
from __future__ import annotations

import json
import os
import pathlib
import random
import re
import ssl
import subprocess
import sys
import tempfile
import textwrap
import time
import urllib.error
import urllib.request
import zipfile
from dataclasses import dataclass
from datetime import datetime, timezone
from xml.etree import ElementTree as ET

import certifi
import google.auth
import pdfplumber
from google.auth.transport.requests import Request as GoogleAuthRequest
from google.oauth2 import service_account

SCRIPT_DIR = pathlib.Path(__file__).resolve().parent
ROOT = SCRIPT_DIR.parent
PROMPT_DIR = SCRIPT_DIR / "prompts"
OUT_DIR = SCRIPT_DIR / "outputs"
ENV_PATH = ROOT / ".env"
STANDARDS_FILENAME = "CAPTE Standards 7- Clay - Sheet1 (1).json"

CHUNK_WORDS = 700

API_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={key}"
VERTEX_AI_SCOPE = "https://www.googleapis.com/auth/cloud-platform"
DEFAULT_GEMINI_MODEL = "gemini-2.5-flash"
DEFAULT_GEMINI_FALLBACK_MODELS = (
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
)

SYSTEM_PROMPT = (
    "You are an accreditation analyst. Use ONLY the provided syllabus text chunks. "
    "Do not infer beyond the text."
)

USER_PROMPT_TEMPLATE = """\
Task: Map CAPTE Standard 7 codes to this course syllabus.

Rules:
- Use ONLY the provided chunks as evidence.
- If the syllabus mentions a standard or objective by code (e.g., "7D2"), ignore the code itself and map based on the surrounding text meaning.
- For each matched standard, provide at least one evidence quote (<=25 words) and the chunk_id.
- Chunk headers include page numbers; use chunk_id as the evidence locator.
- If no evidence exists, omit the standard.
- Output JSON ONLY using the schema below.

Schema:
{{
  "course": "<course name>",
  "matched_standards": [
    {{
      "code": "7D#",
      "description": "<standard description>",
      "confidence": "low|medium|high",
      "evidence": [
        {{"chunk_id": "<id>", "quote": "<verbatim quote>"}}
      ],
      "rationale": "<1-2 sentences>"
    }}
  ]
}}

CAPTE Standards (code -> description):
{standards_json}

Course: {course_name}

Syllabus chunks:
{chunks_block}
"""


class GeminiApiError(RuntimeError):
    def __init__(self, status_code: int | None, message: str, model: str):
        super().__init__(message)
        self.status_code = status_code
        self.message = message
        self.model = model


@dataclass
class VertexAIConfig:
    credentials: object
    project_id: str
    location: str


def load_env(path: pathlib.Path) -> dict:
    if not path.exists():
        return {}
    data = {}
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        data[k.strip()] = v.strip()
    return data


def get_env_value(env: dict, key: str, default: str = "") -> str:
    return str(env.get(key) or os.getenv(key, default) or "").strip()


def resolve_standards_path() -> pathlib.Path:
    override = os.getenv("CAPTE_STANDARDS_PATH", "").strip()
    candidates: list[pathlib.Path] = []
    if override:
        candidates.append(pathlib.Path(override))
    candidates.extend(
        [
            SCRIPT_DIR / STANDARDS_FILENAME,
            ROOT / STANDARDS_FILENAME,
            ROOT / "ai_alignment" / STANDARDS_FILENAME,
        ]
    )
    for path in candidates:
        if path.exists():
            return path
    candidate_text = ", ".join(str(p) for p in candidates)
    raise FileNotFoundError(
        f"CAPTE standards file not found. Checked: {candidate_text}. "
        "Set CAPTE_STANDARDS_PATH if needed."
    )


def load_standards() -> dict:
    inline_json = os.getenv("CAPTE_STANDARDS_JSON", "").strip()
    if inline_json:
        return json.loads(inline_json)
    raw = resolve_standards_path().read_text()
    if not raw.strip().startswith("{"):
        raw = "{" + raw
    return json.loads(raw)


def get_standards_set_metadata() -> dict[str, str | None]:
    return {
        "standards_set_id": os.getenv("CAPTE_STANDARDS_SET_ID", "").strip() or None,
        "standards_set_name": os.getenv("CAPTE_STANDARDS_SET_NAME", "").strip() or None,
        "standards_set_year": os.getenv("CAPTE_STANDARDS_SET_YEAR", "").strip() or None,
    }


def attach_standards_set_metadata(payload: object) -> object:
    if not isinstance(payload, dict):
        return payload

    metadata = get_standards_set_metadata()
    enriched = dict(payload)
    for key, value in metadata.items():
        if value and not enriched.get(key):
            enriched[key] = value
    return enriched


def split_prompt(text: str) -> tuple[str, str]:
    parts = re.split(r"\n\n+", text.strip(), maxsplit=1)
    if len(parts) == 1:
        return "", parts[0]
    return parts[0], parts[1]


def pages_from_pdf(path: pathlib.Path) -> list[tuple[int | None, str]]:
    pages: list[tuple[int | None, str]] = []
    with pdfplumber.open(str(path)) as pdf:
        for idx, page in enumerate(pdf.pages, start=1):
            t = page.extract_text() or ""
            pages.append((idx, t))
    return pages


def text_from_docx(path: pathlib.Path) -> str:
    texts: list[str] = []
    with zipfile.ZipFile(path) as z:
        xml = z.read("word/document.xml")
    root_xml = ET.fromstring(xml)
    ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
    for para in root_xml.findall(".//w:p", ns):
        runs = [t.text for t in para.findall(".//w:t", ns) if t.text]
        if runs:
            texts.append("".join(runs))
    return "\n".join(texts)


def text_from_doc(path: pathlib.Path) -> str:
    result = subprocess.run(
        ["antiword", str(path)],
        check=False,
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        raise ValueError(
            f"antiword failed (exit {result.returncode}): {result.stderr.strip()}"
        )
    text = (result.stdout or "").strip()
    if not text:
        raise ValueError("antiword returned empty text.")
    return text


def clean_text(s: str) -> str:
    s = s.replace("\u2019", "'")
    s = re.sub(r"\s+", " ", s)
    return s.strip()


def chunk_text(s: str, chunk_words: int) -> list[str]:
    words = s.split()
    chunks = []
    for i in range(0, len(words), chunk_words):
        chunk = " ".join(words[i : i + chunk_words])
        if chunk:
            chunks.append(chunk)
    return chunks


def build_prompt_from_pages(
    course_name: str,
    pages: list[tuple[int | None, str]],
    standards_json: str,
) -> tuple[str, str]:
    chunk_lines: list[str] = []
    chunk_index = 1

    for page_num, page_text in pages:
        page_text = clean_text(page_text)
        if not page_text:
            continue
        chunks = chunk_text(page_text, CHUNK_WORDS)
        for ch in chunks:
            chunk_id = f"c{chunk_index:03d}"
            chunk_index += 1
            wrapped = textwrap.fill(ch, width=100)
            page_label = "N/A" if page_num is None else str(page_num)
            chunk_lines.append(f"[{chunk_id} | page {page_label}] {wrapped}")

    chunks_block = "\n\n".join(chunk_lines)
    if not chunks_block:
        chunks_block = "[c000 | page N/A] No extractable text."

    user_prompt = USER_PROMPT_TEMPLATE.format(
        standards_json=standards_json,
        course_name=course_name,
        chunks_block=chunks_block,
    )
    return SYSTEM_PROMPT, user_prompt


def parse_model_candidates(primary_model: str, fallback_models_raw: str) -> list[str]:
    candidates: list[str] = []

    for candidate in [primary_model, *fallback_models_raw.split(",")]:
        cleaned = candidate.strip()
        if cleaned and cleaned not in candidates:
            candidates.append(cleaned)

    if not candidates:
        candidates.append(DEFAULT_GEMINI_MODEL)

    for candidate in DEFAULT_GEMINI_FALLBACK_MODELS:
        if candidate not in candidates:
            candidates.append(candidate)

    return candidates


def resolve_gemini_provider(env: dict) -> str:
    provider = get_env_value(env, "GEMINI_PROVIDER", "ai_studio").lower()
    if provider in {"vertex", "vertex_ai"}:
        return "vertex"
    return "ai_studio"


def load_vertex_ai_config(env: dict) -> VertexAIConfig:
    credentials_path = get_env_value(env, "GOOGLE_APPLICATION_CREDENTIALS")
    scoped_credentials = None
    detected_project_id = ""

    if credentials_path:
        scoped_credentials = service_account.Credentials.from_service_account_file(
            credentials_path,
            scopes=[VERTEX_AI_SCOPE],
        )
        detected_project_id = str(getattr(scoped_credentials, "project_id", "") or "")
    else:
        scoped_credentials, detected_project_id = google.auth.default(
            scopes=[VERTEX_AI_SCOPE],
        )

    project_id = (
        get_env_value(env, "VERTEX_AI_PROJECT")
        or get_env_value(env, "GOOGLE_CLOUD_PROJECT")
        or str(detected_project_id or "")
    )
    location = (
        get_env_value(env, "VERTEX_AI_LOCATION")
        or get_env_value(env, "GOOGLE_CLOUD_LOCATION")
        or "global"
    )

    if not project_id:
        raise RuntimeError(
            "Vertex AI requires VERTEX_AI_PROJECT (or GOOGLE_CLOUD_PROJECT) "
            "or a service-account credential file with a project_id."
        )

    return VertexAIConfig(
        credentials=scoped_credentials,
        project_id=project_id,
        location=location,
    )


def get_vertex_access_token(config: VertexAIConfig) -> str:
    credentials = config.credentials
    if (
        not getattr(credentials, "token", None)
        or not getattr(credentials, "valid", False)
        or getattr(credentials, "expired", False)
    ):
        credentials.refresh(GoogleAuthRequest())

    token = getattr(credentials, "token", None)
    if not token:
        raise RuntimeError("Vertex AI authentication did not yield an access token.")
    return str(token)


def build_vertex_api_url(project_id: str, location: str, model: str) -> str:
    normalized_location = (location or "global").strip() or "global"
    host = (
        "aiplatform.googleapis.com"
        if normalized_location == "global"
        else f"{normalized_location}-aiplatform.googleapis.com"
    )
    return (
        f"https://{host}/v1/projects/{project_id}/locations/{normalized_location}/"
        f"publishers/google/models/{model}:generateContent"
    )


def parse_http_error_message(exc: urllib.error.HTTPError) -> str:
    try:
        raw = exc.read().decode("utf-8", errors="replace")
    except Exception:
        raw = ""
    if not raw:
        return str(exc)
    try:
        payload = json.loads(raw)
        if isinstance(payload, dict):
            error_obj = payload.get("error")
            if isinstance(error_obj, dict):
                detail = error_obj.get("message")
                if detail:
                    return str(detail)
    except Exception:
        pass
    return raw[:800]


def execute_gemini_request(req: urllib.request.Request, model: str) -> dict:
    ssl_context = ssl.create_default_context(cafile=certifi.where())
    max_attempts = 10
    last_status_code: int | None = None
    last_message = ""

    for attempt in range(1, max_attempts + 1):
        try:
            with urllib.request.urlopen(req, timeout=120, context=ssl_context) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            message = parse_http_error_message(exc)
            last_status_code = exc.code
            last_message = message
            lowered = message.lower()
            permanent_quota_hints = (
                "free quota",
                "quota",
                "quota exceeded",
                "quota metric",
                "resource_exhausted",
                "resource has been exhausted",
            )
            if exc.code == 429 and any(hint in lowered for hint in permanent_quota_hints):
                raise GeminiApiError(exc.code, message, model) from exc
            if exc.code in {429, 500, 502, 503, 504} and attempt < max_attempts:
                retry_after = exc.headers.get("Retry-After")
                if retry_after and retry_after.isdigit():
                    delay = int(retry_after)
                else:
                    base_delay = min(300, 2 ** attempt)
                    jitter = random.uniform(0, 1)
                    delay = int(base_delay + jitter)
                print(
                    f"Gemini request hit HTTP {exc.code} ({message}); retrying in {delay}s "
                    f"(attempt {attempt}/{max_attempts})"
                )
                time.sleep(delay)
                continue
            raise GeminiApiError(exc.code, message, model) from exc
        except urllib.error.URLError as exc:
            if attempt < max_attempts:
                delay = min(120, 2 ** attempt)
                print(
                    f"Gemini request network error ({exc.reason}); retrying in {delay}s "
                    f"(attempt {attempt}/{max_attempts})"
                )
                time.sleep(delay)
                continue
            raise GeminiApiError(None, f"Gemini API network error: {exc.reason}", model) from exc

    raise GeminiApiError(
        last_status_code,
        last_message or "Gemini API failed after all retry attempts.",
        model,
    )


def should_fallback_model(exc: GeminiApiError) -> bool:
    return exc.status_code in {404, 429}


def call_ai_studio_single_model(
    api_key: str,
    model: str,
    system_prompt: str,
    user_prompt: str,
) -> dict:
    url = API_URL.format(model=model, key=api_key)
    payload = {
        "contents": [
            {
                "role": "user",
                "parts": [{"text": user_prompt}],
            }
        ],
        "generationConfig": {
            "temperature": 0.2,
        },
    }
    if system_prompt:
        payload["system_instruction"] = {"parts": [{"text": system_prompt}]}

    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    return execute_gemini_request(req, model)


def call_vertex_ai_single_model(
    vertex_config: VertexAIConfig,
    model: str,
    system_prompt: str,
    user_prompt: str,
) -> dict:
    url = build_vertex_api_url(vertex_config.project_id, vertex_config.location, model)
    access_token = get_vertex_access_token(vertex_config)
    payload = {
        "contents": [
            {
                "role": "user",
                "parts": [{"text": user_prompt}],
            }
        ],
        "generationConfig": {
            "temperature": 0.2,
        },
    }
    if system_prompt:
        payload["systemInstruction"] = {"parts": [{"text": system_prompt}]}

    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    return execute_gemini_request(req, model)


def call_gemini(
    api_key: str,
    model_candidates: list[str],
    system_prompt: str,
    user_prompt: str,
    provider: str = "ai_studio",
    vertex_config: VertexAIConfig | None = None,
) -> tuple[dict, str]:
    errors: list[str] = []

    for index, model in enumerate(model_candidates):
        try:
            if provider == "vertex":
                if vertex_config is None:
                    raise RuntimeError("Vertex AI provider selected without configuration.")
                response = call_vertex_ai_single_model(
                    vertex_config,
                    model,
                    system_prompt,
                    user_prompt,
                )
            else:
                response = call_ai_studio_single_model(
                    api_key,
                    model,
                    system_prompt,
                    user_prompt,
                )
            return response, model
        except GeminiApiError as exc:
            status = "network" if exc.status_code is None else f"HTTP {exc.status_code}"
            errors.append(f"{model}: {status} ({exc.message})")
            if should_fallback_model(exc) and index < len(model_candidates) - 1:
                next_model = model_candidates[index + 1]
                print(
                    f"Gemini model {model} failed with {status}; "
                    f"falling back to {next_model}"
                )
                continue
            raise RuntimeError("; ".join(errors)) from exc

    raise RuntimeError("; ".join(errors) or "No Gemini models configured.")


def extract_text(response: dict) -> str:
    try:
        return response["candidates"][0]["content"]["parts"][0]["text"]
    except Exception:
        return ""


def parse_model_json_output(text: str) -> dict:
    candidate = (text or "").strip()
    if not candidate:
        raise ValueError("Gemini returned empty text.")

    fenced_match = re.search(r"```(?:json)?\s*(\{.*\})\s*```", candidate, re.DOTALL)
    if fenced_match:
        candidate = fenced_match.group(1).strip()

    try:
        return json.loads(candidate)
    except json.JSONDecodeError:
        object_match = re.search(r"(\{.*\})", candidate, re.DOTALL)
        if object_match:
            return json.loads(object_match.group(1))
        raise


def upload_outputs_to_gcs(
    out_files: list[pathlib.Path],
    bucket_name: str,
    prefix: str,
    run_stamp: str | None = None,
    metadata_by_name: dict[str, dict[str, str]] | None = None,
) -> None:
    try:
        from google.cloud import storage  # type: ignore
    except Exception as exc:
        print("GCS upload skipped: google-cloud-storage is not installed.", exc)
        return

    client = storage.Client()
    bucket = client.bucket(bucket_name)
    use_stamp = run_stamp or datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    base_prefix = prefix.strip().strip("/")
    if base_prefix:
        base_prefix = f"{base_prefix}/{use_stamp}"
    else:
        base_prefix = use_stamp

    uploaded = 0
    for path in out_files:
        blob_path = f"{base_prefix}/{path.name}"
        blob = bucket.blob(blob_path)
        blob.metadata = {
            str(key): str(value)
            for key, value in (metadata_by_name or {}).get(path.name, {}).items()
            if str(key).strip() and str(value).strip()
        } or None
        blob.upload_from_filename(str(path), content_type="application/json")
        uploaded += 1
        print(f"Uploaded gs://{bucket_name}/{blob_path}")

    print(f"GCS upload complete: {uploaded} file(s) to gs://{bucket_name}/{base_prefix}/")


def sanitize_blob_stem(blob_name: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "_", blob_name).strip("_")


def discover_admin_blob_names(
    client,
    bucket_name: str,
    prefix: str,
    target_blob: str,
) -> list[str]:
    if target_blob:
        return [target_blob]

    normalized = prefix.strip().strip("/")
    if normalized:
        normalized = f"{normalized}/"

    names: list[str] = []
    for blob in client.list_blobs(bucket_name, prefix=normalized):
        name = blob.name or ""
        if not name or name.endswith("/"):
            continue
        ext = pathlib.Path(name).suffix.lower()
        if ext in {".pdf", ".docx", ".doc"}:
            names.append(name)
    return sorted(set(names))


def load_blob_pages(client, bucket_name: str, blob_name: str) -> list[tuple[int | None, str]]:
    ext = pathlib.Path(blob_name).suffix.lower()
    if ext not in {".pdf", ".docx", ".doc"}:
        raise ValueError(f"Unsupported extension for automated mode: {ext}")

    with tempfile.NamedTemporaryFile(delete=False, suffix=ext) as tmp:
        tmp_path = pathlib.Path(tmp.name)

    client.bucket(bucket_name).blob(blob_name).download_to_filename(str(tmp_path))

    try:
        if ext == ".pdf":
            return pages_from_pdf(tmp_path)
        if ext == ".docx":
            return [(None, text_from_docx(tmp_path))]
        return [(None, text_from_doc(tmp_path))]
    finally:
        tmp_path.unlink(missing_ok=True)


def load_local_file_pages(local_path: pathlib.Path) -> list[tuple[int | None, str]]:
    ext = local_path.suffix.lower()
    if ext == ".pdf":
        return pages_from_pdf(local_path)
    if ext == ".docx":
        return [(None, text_from_docx(local_path))]
    if ext == ".doc":
        return [(None, text_from_doc(local_path))]
    raise ValueError(f"Unsupported extension for local upload mode: {ext}")


def run_prompt_mode(
    api_key: str,
    model_candidates: list[str],
    gcs_bucket: str,
    gcs_prefix: str,
    provider: str = "ai_studio",
    vertex_config: VertexAIConfig | None = None,
) -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    prompt_files = sorted(PROMPT_DIR.glob("*.txt"))
    if not prompt_files:
        print("No prompts found in", PROMPT_DIR)
        sys.exit(1)

    out_files: list[pathlib.Path] = []
    failures = 0
    for path in prompt_files:
        system_prompt, user_prompt = split_prompt(path.read_text())
        print("Running", path.name)
        out_path = OUT_DIR / f"{path.stem}.json"
        try:
            response, used_model = call_gemini(
                api_key,
                model_candidates,
                system_prompt,
                user_prompt,
                provider=provider,
                vertex_config=vertex_config,
            )
            text = extract_text(response)
            try:
                parsed = attach_standards_set_metadata(parse_model_json_output(text))
                out_path.write_text(json.dumps(parsed, indent=2))
            except Exception:
                out_path.write_text(text or json.dumps(response, indent=2))
        except Exception as exc:
            failures += 1
            out_path.write_text(
                json.dumps(
                    {
                        "status": "error",
                        "error": str(exc),
                        "source_prompt": path.name,
                        "requested_models": model_candidates,
                        "generated_at": datetime.now(timezone.utc).isoformat(),
                    },
                    indent=2,
                )
            )
            print(f"Failed {path.name}: {exc}")
        else:
            print(f"Completed {path.name} with model {used_model}")
        out_files.append(out_path)

        time.sleep(0.5)

    if gcs_bucket:
        upload_outputs_to_gcs(out_files, gcs_bucket, gcs_prefix)

    if failures:
        print(f"Completed with {failures} failed prompt(s).")
    print("Done. Outputs in", OUT_DIR)


def run_admin_upload_mode(
    api_key: str,
    model_candidates: list[str],
    source_bucket: str,
    source_prefix: str,
    target_blob: str,
    output_bucket: str,
    output_prefix: str,
    document_id: str = "",
    provider: str = "ai_studio",
    vertex_config: VertexAIConfig | None = None,
) -> None:
    try:
        from google.cloud import storage  # type: ignore
    except Exception as exc:
        print("Admin-upload mode requires google-cloud-storage.", exc)
        sys.exit(1)

    client = storage.Client()
    blob_names = discover_admin_blob_names(client, source_bucket, source_prefix, target_blob)
    if not blob_names:
        print("No admin uploads found to process.")
        return

    standards_json = json.dumps(load_standards(), indent=2)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_files: list[pathlib.Path] = []
    output_metadata_by_name: dict[str, dict[str, str]] = {}
    failures = 0
    run_stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")

    for blob_name in blob_names:
        try:
            pages = load_blob_pages(client, source_bucket, blob_name)
        except Exception as exc:
            print(f"Skipping {blob_name}: {exc}")
            continue

        course_name = pathlib.Path(blob_name).name
        system_prompt, user_prompt = build_prompt_from_pages(
            course_name=course_name,
            pages=pages,
            standards_json=standards_json,
        )

        safe_stem = sanitize_blob_stem(pathlib.Path(blob_name).stem)
        out_path = OUT_DIR / f"{safe_stem}.json"
        try:
            print("Running upload", blob_name)
            response, used_model = call_gemini(
                api_key,
                model_candidates,
                system_prompt,
                user_prompt,
                provider=provider,
                vertex_config=vertex_config,
            )
            text = extract_text(response)
            try:
                parsed = attach_standards_set_metadata(parse_model_json_output(text))
                out_path.write_text(json.dumps(parsed, indent=2))
            except Exception:
                out_path.write_text(text or json.dumps(response, indent=2))
        except Exception as exc:
            failures += 1
            out_path.write_text(
                json.dumps(
                    {
                        "status": "error",
                        "error": str(exc),
                        "source_blob": blob_name,
                        "requested_models": model_candidates,
                        "generated_at": datetime.now(timezone.utc).isoformat(),
                    },
                    indent=2,
                )
            )
            print(f"Failed upload {blob_name}: {exc}")
        else:
            print(f"Completed upload {blob_name} with model {used_model}")
        out_files.append(out_path)
        output_metadata_by_name[out_path.name] = {
            "admin_upload_doc_id": document_id,
            "admin_upload_source_blob": blob_name,
            "ai_alignment_mode": "admin_upload",
        }
        time.sleep(0.5)

    if not out_files:
        print("No upload files were processed successfully.")
        return

    upload_outputs_to_gcs(
        out_files,
        output_bucket,
        output_prefix,
        run_stamp=run_stamp,
        metadata_by_name=output_metadata_by_name,
    )
    if failures:
        print(f"Completed with {failures} failed upload(s).")
    print(f"Processed {len(out_files)} uploaded file(s).")


def run_local_upload_mode(
    api_key: str,
    model_candidates: list[str],
    local_upload_file: str,
    provider: str = "ai_studio",
    vertex_config: VertexAIConfig | None = None,
) -> None:
    upload_path = pathlib.Path(local_upload_file).expanduser().resolve()
    if not upload_path.exists():
        print(f"Local upload file not found: {upload_path}")
        sys.exit(1)

    standards_json = json.dumps(load_standards(), indent=2)
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    pages = load_local_file_pages(upload_path)
    system_prompt, user_prompt = build_prompt_from_pages(
        course_name=upload_path.name,
        pages=pages,
        standards_json=standards_json,
    )

    out_path = OUT_DIR / f"{sanitize_blob_stem(upload_path.stem)}.json"
    response, used_model = call_gemini(
        api_key,
        model_candidates,
        system_prompt,
        user_prompt,
        provider=provider,
        vertex_config=vertex_config,
    )
    text = extract_text(response)
    try:
        parsed = attach_standards_set_metadata(parse_model_json_output(text))
        out_path.write_text(json.dumps(parsed, indent=2))
    except Exception:
        out_path.write_text(text or json.dumps(response, indent=2))

    print(f"Completed local upload {upload_path.name} with model {used_model}")
    print(f"Local upload output written to {out_path}")


def main() -> None:
    env = load_env(ENV_PATH)
    provider = resolve_gemini_provider(env)
    api_key = (
        env.get("GEMINI_API_KEY_OVERRIDE")
        or os.getenv("GEMINI_API_KEY_OVERRIDE")
        or env.get("GEMINI_API_KEY")
        or os.getenv("GEMINI_API_KEY")
    )
    model = env.get("GEMINI_MODEL") or os.getenv("GEMINI_MODEL") or DEFAULT_GEMINI_MODEL
    fallback_models = (
        env.get("GEMINI_FALLBACK_MODELS")
        or os.getenv("GEMINI_FALLBACK_MODELS")
        or ""
    )
    model_candidates = parse_model_candidates(model, fallback_models)
    gcs_bucket = env.get("GCS_OUTPUT_BUCKET") or os.getenv("GCS_OUTPUT_BUCKET", "")
    gcs_prefix = env.get("GCS_OUTPUT_PREFIX") or os.getenv("GCS_OUTPUT_PREFIX") or "ai_alignment/outputs"

    admin_bucket = env.get("ADMIN_UPLOAD_BUCKET") or os.getenv("ADMIN_UPLOAD_BUCKET", "")
    admin_prefix = env.get("ADMIN_UPLOAD_PREFIX") or os.getenv("ADMIN_UPLOAD_PREFIX") or "admin_uploads/"
    admin_target = env.get("ADMIN_UPLOAD_TARGET_PATH") or os.getenv("ADMIN_UPLOAD_TARGET_PATH", "")
    admin_document_id = env.get("ADMIN_UPLOAD_DOC_ID") or os.getenv("ADMIN_UPLOAD_DOC_ID", "")
    local_upload_file = env.get("LOCAL_UPLOAD_FILE") or os.getenv("LOCAL_UPLOAD_FILE", "")

    vertex_config = None
    if provider == "vertex":
        vertex_config = load_vertex_ai_config(env)
    elif not api_key:
        print("Missing GEMINI_API_KEY_OVERRIDE or GEMINI_API_KEY in .env or environment.")
        sys.exit(1)

    print("Gemini provider:", provider)
    print("Gemini model candidates:", ", ".join(model_candidates))

    if local_upload_file:
        run_local_upload_mode(
            api_key=api_key,
            model_candidates=model_candidates,
            local_upload_file=local_upload_file,
            provider=provider,
            vertex_config=vertex_config,
        )
        return

    if admin_bucket or admin_target:
        source_bucket = admin_bucket or gcs_bucket
        if not source_bucket:
            print("Admin-upload mode requested but ADMIN_UPLOAD_BUCKET is missing.")
            sys.exit(1)
        output_bucket = gcs_bucket or source_bucket
        run_admin_upload_mode(
            api_key=api_key,
            model_candidates=model_candidates,
            source_bucket=source_bucket,
            source_prefix=admin_prefix,
            target_blob=admin_target,
            output_bucket=output_bucket,
            output_prefix=gcs_prefix,
            document_id=admin_document_id,
            provider=provider,
            vertex_config=vertex_config,
        )
        return

    run_prompt_mode(
        api_key=api_key,
        model_candidates=model_candidates,
        gcs_bucket=gcs_bucket,
        gcs_prefix=gcs_prefix,
        provider=provider,
        vertex_config=vertex_config,
    )


if __name__ == "__main__":
    main()
