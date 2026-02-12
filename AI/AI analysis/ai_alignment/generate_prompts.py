#!/usr/bin/env python3
"""Generate LLM prompts for CAPTE Standard 7 alignment.

This script does NOT call any AI. It produces prompt files and inputs
so you can run them with your preferred provider (Gemini, OpenAI, etc.).
"""
from __future__ import annotations

import json
import pathlib
import re
import textwrap
import zipfile
from xml.etree import ElementTree as ET

import pdfplumber

ROOT = pathlib.Path(__file__).resolve().parents[1]
STANDARDS_PATH = ROOT / "CAPTE Standards 7- Clay - Sheet1 (1).json"
COURSE_DIR = ROOT / "First Year DPT Courses"
OUT_PROMPTS = ROOT / "ai_alignment" / "prompts"
OUT_INPUTS = ROOT / "ai_alignment" / "inputs"

CHUNK_WORDS = 700  # keep manageable for LLM context

SYSTEM_PROMPT = (
    "You are an accreditation analyst. Use ONLY the provided syllabus text chunks. "
    "Do not infer beyond the text."
)

USER_PROMPT_TEMPLATE = """\
Task: Map CAPTE Standard 7 codes to this course syllabus.

Rules:
- Use ONLY the provided chunks as evidence.
- If the syllabus mentions a standard or objective by code (e.g., \"7D2\"), ignore the code itself and map based on the surrounding text meaning.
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


def load_standards() -> dict:
    raw = STANDARDS_PATH.read_text()
    if not raw.strip().startswith("{"):
        raw = "{" + raw
    return json.loads(raw)


def pages_from_pdf(path: pathlib.Path) -> list[tuple[int, str]]:
    pages = []
    with pdfplumber.open(str(path)) as pdf:
        for idx, page in enumerate(pdf.pages, start=1):
            t = page.extract_text() or ""
            pages.append((idx, t))
    return pages


def text_from_docx(path: pathlib.Path) -> str:
    texts = []
    with zipfile.ZipFile(path) as z:
        xml = z.read("word/document.xml")
    root_xml = ET.fromstring(xml)
    ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
    for para in root_xml.findall(".//w:p", ns):
        runs = [t.text for t in para.findall(".//w:t", ns) if t.text]
        if runs:
            texts.append("".join(runs))
    return "\n".join(texts)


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


def main() -> None:
    standards = load_standards()
    standards_json = json.dumps(standards, indent=2)

    OUT_PROMPTS.mkdir(parents=True, exist_ok=True)
    OUT_INPUTS.mkdir(parents=True, exist_ok=True)

    for path in sorted(COURSE_DIR.iterdir()):
        if path.suffix.lower() == ".pdf":
            pages = pages_from_pdf(path)
        elif path.suffix.lower() == ".docx":
            pages = [(None, text_from_docx(path))]
        else:
            continue

        chunk_lines = []
        input_chunks = []
        chunk_index = 1
        for page_num, page_text in pages:
            page_text = clean_text(page_text)
            if not page_text:
                continue
            chunks = chunk_text(page_text, CHUNK_WORDS)
            for ch in chunks:
                chunk_id = f"c{chunk_index:03d}"
                chunk_index += 1
                input_chunks.append({"chunk_id": chunk_id, "page": page_num, "text": ch})
                wrapped = textwrap.fill(ch, width=100)
                page_label = "N/A" if page_num is None else str(page_num)
                chunk_lines.append(f"[{chunk_id} | page {page_label}] {wrapped}")

        chunks_block = "\n\n".join(chunk_lines)
        prompt = USER_PROMPT_TEMPLATE.format(
            standards_json=standards_json,
            course_name=path.name,
            chunks_block=chunks_block,
        )

        prompt_path = OUT_PROMPTS / f"{path.stem}.txt"
        prompt_path.write_text(f"{SYSTEM_PROMPT}\n\n{prompt}")

        input_path = OUT_INPUTS / f"{path.stem}.json"
        input_path.write_text(
            json.dumps(
                {
                    "course": path.name,
                    "standards": standards,
                    "chunks": input_chunks,
                },
                indent=2,
            )
        )

    print("Prompts written to", OUT_PROMPTS)
    print("Inputs written to", OUT_INPUTS)


if __name__ == "__main__":
    main()
