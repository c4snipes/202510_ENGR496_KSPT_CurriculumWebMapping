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
from datetime import datetime, timezone
from xml.etree import ElementTree as ET

import certifi
import pdfplumber

SCRIPT_DIR = pathlib.Path(__file__).resolve().parent
ROOT = SCRIPT_DIR.parent
PROMPT_DIR = SCRIPT_DIR / "prompts"
OUT_DIR = SCRIPT_DIR / "outputs"
ENV_PATH = ROOT / ".env"
STANDARDS_FILENAME = "CAPTE Standards 7- Clay - Sheet1 (1).json"

CHUNK_WORDS = 700

API_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={key}"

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
    raw = resolve_standards_path().read_text()
    if not raw.strip().startswith("{"):
        raw = "{" + raw
    return json.loads(raw)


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


def call_gemini(api_key: str, model: str, system_prompt: str, user_prompt: str) -> dict:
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

    ssl_context = ssl.create_default_context(cafile=certifi.where())
    max_attempts = 10

    def parse_error_message(exc: urllib.error.HTTPError) -> str:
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

    for attempt in range(1, max_attempts + 1):
        try:
            with urllib.request.urlopen(req, timeout=120, context=ssl_context) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            message = parse_error_message(exc)
            # Retry on transient/rate-limit errors.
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
            raise RuntimeError(f"Gemini API HTTP {exc.code}: {message}") from exc
        except urllib.error.URLError as exc:
            if attempt < max_attempts:
                delay = min(120, 2 ** attempt)
                print(
                    f"Gemini request network error ({exc.reason}); retrying in {delay}s "
                    f"(attempt {attempt}/{max_attempts})"
                )
                time.sleep(delay)
                continue
            raise RuntimeError(f"Gemini API network error: {exc.reason}") from exc

    raise RuntimeError("Gemini API failed after all retry attempts.")


def extract_text(response: dict) -> str:
    try:
        return response["candidates"][0]["content"]["parts"][0]["text"]
    except Exception:
        return ""


def upload_outputs_to_gcs(
    out_files: list[pathlib.Path],
    bucket_name: str,
    prefix: str,
    run_stamp: str | None = None,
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


def run_prompt_mode(api_key: str, model: str, gcs_bucket: str, gcs_prefix: str) -> None:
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
            response = call_gemini(api_key, model, system_prompt, user_prompt)
            text = extract_text(response)
            try:
                parsed = json.loads(text)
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
                        "model": model,
                        "generated_at": datetime.now(timezone.utc).isoformat(),
                    },
                    indent=2,
                )
            )
            print(f"Failed {path.name}: {exc}")
        out_files.append(out_path)

        time.sleep(0.5)

    if gcs_bucket:
        upload_outputs_to_gcs(out_files, gcs_bucket, gcs_prefix)

    if failures:
        print(f"Completed with {failures} failed prompt(s).")
    print("Done. Outputs in", OUT_DIR)


def run_admin_upload_mode(
    api_key: str,
    model: str,
    source_bucket: str,
    source_prefix: str,
    target_blob: str,
    output_bucket: str,
    output_prefix: str,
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
            response = call_gemini(api_key, model, system_prompt, user_prompt)
            text = extract_text(response)
            try:
                parsed = json.loads(text)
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
                        "model": model,
                        "generated_at": datetime.now(timezone.utc).isoformat(),
                    },
                    indent=2,
                )
            )
            print(f"Failed upload {blob_name}: {exc}")
        out_files.append(out_path)
        time.sleep(0.5)

    if not out_files:
        print("No upload files were processed successfully.")
        return

    upload_outputs_to_gcs(out_files, output_bucket, output_prefix, run_stamp=run_stamp)
    if failures:
        print(f"Completed with {failures} failed upload(s).")
    print(f"Processed {len(out_files)} uploaded file(s).")


def main() -> None:
    env = load_env(ENV_PATH)
    api_key = env.get("GEMINI_API_KEY") or os.getenv("GEMINI_API_KEY")
    model = env.get("GEMINI_MODEL") or os.getenv("GEMINI_MODEL") or "gemini-2.5-pro"
    gcs_bucket = env.get("GCS_OUTPUT_BUCKET") or os.getenv("GCS_OUTPUT_BUCKET", "")
    gcs_prefix = env.get("GCS_OUTPUT_PREFIX") or os.getenv("GCS_OUTPUT_PREFIX") or "ai_alignment/outputs"

    admin_bucket = env.get("ADMIN_UPLOAD_BUCKET") or os.getenv("ADMIN_UPLOAD_BUCKET", "")
    admin_prefix = env.get("ADMIN_UPLOAD_PREFIX") or os.getenv("ADMIN_UPLOAD_PREFIX") or "admin_uploads/"
    admin_target = env.get("ADMIN_UPLOAD_TARGET_PATH") or os.getenv("ADMIN_UPLOAD_TARGET_PATH", "")

    if not api_key:
        print("Missing GEMINI_API_KEY in .env or environment.")
        sys.exit(1)

    if admin_bucket or admin_target:
        source_bucket = admin_bucket or gcs_bucket
        if not source_bucket:
            print("Admin-upload mode requested but ADMIN_UPLOAD_BUCKET is missing.")
            sys.exit(1)
        output_bucket = gcs_bucket or source_bucket
        run_admin_upload_mode(
            api_key=api_key,
            model=model,
            source_bucket=source_bucket,
            source_prefix=admin_prefix,
            target_blob=admin_target,
            output_bucket=output_bucket,
            output_prefix=gcs_prefix,
        )
        return

    run_prompt_mode(api_key=api_key, model=model, gcs_bucket=gcs_bucket, gcs_prefix=gcs_prefix)


if __name__ == "__main__":
    main()
