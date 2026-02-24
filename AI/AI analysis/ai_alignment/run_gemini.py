#!/usr/bin/env python3
"""Batch-run Gemini alignment over prepared prompts.

Reads prompts from ai_alignment/prompts/*.txt and writes JSON outputs to
ai_alignment/outputs/*.json. Requires GEMINI_API_KEY and GEMINI_MODEL in .env.
"""
from __future__ import annotations

import json
import os
import pathlib
import re
import sys
import time
import urllib.request
import ssl
from datetime import datetime, timezone

import certifi

ROOT = pathlib.Path(__file__).resolve().parents[1]
PROMPT_DIR = ROOT / "ai_alignment" / "prompts"
OUT_DIR = ROOT / "ai_alignment" / "outputs"
ENV_PATH = ROOT / ".env"

API_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={key}"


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


def split_prompt(text: str) -> tuple[str, str]:
    parts = re.split(r"\n\n+", text.strip(), maxsplit=1)
    if len(parts) == 1:
        return "", parts[0]
    return parts[0], parts[1]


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
    with urllib.request.urlopen(req, timeout=120, context=ssl_context) as resp:
        return json.loads(resp.read().decode("utf-8"))


def extract_text(response: dict) -> str:
    # Gemini returns candidates[0].content.parts[0].text
    try:
        return response["candidates"][0]["content"]["parts"][0]["text"]
    except Exception:
        return ""


def upload_outputs_to_gcs(
    out_files: list[pathlib.Path],
    bucket_name: str,
    prefix: str,
) -> None:
    try:
        from google.cloud import storage  # type: ignore
    except Exception as exc:
        print("GCS upload skipped: google-cloud-storage is not installed.", exc)
        return

    client = storage.Client()
    bucket = client.bucket(bucket_name)
    run_stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    base_prefix = prefix.strip().strip("/")
    if base_prefix:
        base_prefix = f"{base_prefix}/{run_stamp}"
    else:
        base_prefix = run_stamp

    uploaded = 0
    for path in out_files:
        blob_path = f"{base_prefix}/{path.name}"
        blob = bucket.blob(blob_path)
        blob.upload_from_filename(str(path), content_type="application/json")
        uploaded += 1
        print(f"Uploaded gs://{bucket_name}/{blob_path}")

    print(f"GCS upload complete: {uploaded} file(s) to gs://{bucket_name}/{base_prefix}/")


def main() -> None:
    env = load_env(ENV_PATH)
    api_key = env.get("GEMINI_API_KEY") or os.getenv("GEMINI_API_KEY")
    model = env.get("GEMINI_MODEL") or os.getenv("GEMINI_MODEL") or "gemini-2.5-pro"
    gcs_bucket = env.get("GCS_OUTPUT_BUCKET") or os.getenv("GCS_OUTPUT_BUCKET", "")
    gcs_prefix = env.get("GCS_OUTPUT_PREFIX") or os.getenv("GCS_OUTPUT_PREFIX") or "ai_alignment/outputs"

    if not api_key:
        print("Missing GEMINI_API_KEY in .env or environment.")
        sys.exit(1)

    OUT_DIR.mkdir(parents=True, exist_ok=True)

    prompt_files = sorted(PROMPT_DIR.glob("*.txt"))
    if not prompt_files:
        print("No prompts found in", PROMPT_DIR)
        sys.exit(1)

    out_files: list[pathlib.Path] = []
    for path in prompt_files:
        system_prompt, user_prompt = split_prompt(path.read_text())
        print("Running", path.name)
        response = call_gemini(api_key, model, system_prompt, user_prompt)
        text = extract_text(response)
        out_path = OUT_DIR / f"{path.stem}.json"

        # Best effort: save parsed JSON if model returns JSON; otherwise save raw text
        try:
            parsed = json.loads(text)
            out_path.write_text(json.dumps(parsed, indent=2))
        except Exception:
            out_path.write_text(text or json.dumps(response, indent=2))
        out_files.append(out_path)

        time.sleep(0.5)  # light rate-limit buffer

    if gcs_bucket:
        upload_outputs_to_gcs(out_files, gcs_bucket, gcs_prefix)

    print("Done. Outputs in", OUT_DIR)


if __name__ == "__main__":
    main()
