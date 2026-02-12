#!/usr/bin/env python3
"""Build a minimal, reviewer-friendly PDF from Gemini outputs.

Creates:
- ai_alignment/review_report.txt
- ai_alignment/review_report.pdf

Uses cupsfilter (macOS) to convert text -> PDF.
"""
from __future__ import annotations

import json
import pathlib
import subprocess

ROOT = pathlib.Path(__file__).resolve().parents[1]
INPUT_DIR = ROOT / "ai_alignment" / "inputs"
OUTPUT_DIR = ROOT / "ai_alignment" / "outputs"
TXT_PATH = ROOT / "ai_alignment" / "review_report.txt"
PDF_PATH = ROOT / "ai_alignment" / "review_report.pdf"


def load_inputs() -> dict:
    inputs = {}
    for path in INPUT_DIR.glob("*.json"):
        data = json.loads(path.read_text())
        chunk_map = {
            c["chunk_id"]: {"text": c.get("text", ""), "page": c.get("page")}
            for c in data.get("chunks", [])
        }
        inputs[data.get("course", path.stem)] = chunk_map
        inputs[path.stem] = chunk_map
    return inputs


def parse_json_maybe_fenced(text: str) -> dict | None:
    text = text.strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].startswith("```"):
            lines = lines[:-1]
        text = "\n".join(lines).strip()
    try:
        return json.loads(text)
    except Exception:
        return None


def load_outputs() -> list[dict]:
    outputs = []
    for path in OUTPUT_DIR.glob("*.json"):
        data = parse_json_maybe_fenced(path.read_text())
        if not data:
            continue
        data["_output_stem"] = path.stem
        outputs.append(data)
    return outputs


def main() -> None:
    chunk_maps = load_inputs()
    outputs = load_outputs()

    lines = []
    lines.append("CAPTE Standard 7 Alignment Review")
    lines.append("Generated from Gemini outputs with cited evidence chunks.")
    lines.append("")

    for data in sorted(outputs, key=lambda d: d.get("course", "")):
        course = data.get("course", "(unknown course)")
        chunk_map = (
            chunk_maps.get(course)
            or chunk_maps.get(data.get("_output_stem", ""))
            or {}
        )

        lines.append("=" * 80)
        lines.append(f"COURSE: {course}")
        lines.append("=" * 80)
        lines.append("")
        lines.append("")

        for match in data.get("matched_standards", []):
            code = match.get("code", "")
            desc = match.get("description", "")
            confidence = match.get("confidence", "")
            rationale = match.get("rationale", "")

            lines.append("-" * 80)
            lines.append(f"STANDARD: {code}")
            lines.append("")
            lines.append(f"DESCRIPTION: {desc}")
            lines.append("")
            lines.append(f"CONFIDENCE: {confidence}")
            lines.append("")
            lines.append(f"RATIONALE: {rationale}")
            lines.append("")

            evidence = match.get("evidence", [])
            if not evidence:
                lines.append("Evidence: (none)")
            else:
                for idx, ev in enumerate(evidence, start=1):
                    chunk_id = ev.get("chunk_id", "")
                    quote = ev.get("quote", "")
                    chunk_info = chunk_map.get(chunk_id, {})
                    page = chunk_info.get("page")
                    page_label = "" if page is None else f" (approx page {page})"
                    chunk_text = chunk_info.get("text", "")

                    lines.append(f"EVIDENCE {idx} QUOTE:")
                    lines.append(f"  {quote}")
                    lines.append("")
                    lines.append(f"CHUNK {idx} ID: {chunk_id}{page_label}")
                    if chunk_text:
                        lines.append("")
                        lines.append(f"CHUNK {idx} TEXT:")
                        lines.append(chunk_text)
                        lines.append("")

            lines.append("Reviewer decision: ____ Approve  ____ Deny  ____ Needs more evidence")
            lines.append("Reviewer notes:")
            lines.append("")
            lines.append("")

        lines.append("")
        lines.append("")

    TXT_PATH.write_text("\n".join(lines))

    # cupsfilter writes PDF bytes to stdout
    result = subprocess.run(
        ["/usr/sbin/cupsfilter", "-m", "application/pdf", str(TXT_PATH)],
        check=True,
        capture_output=True,
    )
    PDF_PATH.write_bytes(result.stdout)

    print("Wrote", TXT_PATH)
    print("Wrote", PDF_PATH)


if __name__ == "__main__":
    main()
