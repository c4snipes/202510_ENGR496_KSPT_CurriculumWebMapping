#!/usr/bin/env python3
"""Build reviewer-friendly evidence report from Gemini outputs.

Outputs:
- ai_alignment/review_report.csv
- ai_alignment/review_report.md

Each match includes the evidence quote and the full chunk text so a reviewer
can see the exact context used for the decision.
"""
from __future__ import annotations

import csv
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parents[1]
INPUT_DIR = ROOT / "ai_alignment" / "inputs"
OUTPUT_DIR = ROOT / "ai_alignment" / "outputs"
CSV_PATH = ROOT / "ai_alignment" / "review_report.csv"
MD_PATH = ROOT / "ai_alignment" / "review_report.md"


def load_inputs() -> dict:
    inputs = {}
    for path in INPUT_DIR.glob("*.json"):
        data = json.loads(path.read_text())
        chunk_map = {
            c["chunk_id"]: {
                "text": c.get("text", ""),
                "page": c.get("page"),
            }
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

    rows = []
    md_lines = ["# CAPTE Alignment Review Report", ""]

    for data in sorted(outputs, key=lambda d: d.get("course", "")):
        course = data.get("course", "(unknown course)")
        chunk_map = (
            chunk_maps.get(course)
            or chunk_maps.get(data.get("_output_stem", ""))
            or {}
        )
        md_lines.append(f"## {course}")
        md_lines.append("")

        for match in data.get("matched_standards", []):
            code = match.get("code", "")
            desc = match.get("description", "")
            confidence = match.get("confidence", "")
            rationale = match.get("rationale", "")
            evidence = match.get("evidence", [])

            if not evidence:
                rows.append(
                    {
                        "course": course,
                        "code": code,
                        "description": desc,
                        "confidence": confidence,
                        "rationale": rationale,
                        "chunk_id": "",
                        "page": "",
                        "quote": "",
                        "chunk_text": "",
                        "review_decision": "",
                        "review_notes": "",
                    }
                )
                md_lines.append(f"- **{code}**: {desc} (confidence: {confidence})")
                md_lines.append(f"  Rationale: {rationale}")
                md_lines.append("  Evidence: (none)")
                md_lines.append("")
                continue

            for ev in evidence:
                chunk_id = ev.get("chunk_id", "")
                quote = ev.get("quote", "")
                chunk_info = chunk_map.get(chunk_id, {})
                chunk_text = chunk_info.get("text", "")
                page = chunk_info.get("page")
                page_label = "" if page is None else str(page)

                rows.append(
                    {
                        "course": course,
                        "code": code,
                        "description": desc,
                        "confidence": confidence,
                        "rationale": rationale,
                        "chunk_id": chunk_id,
                        "page": page_label,
                        "quote": quote,
                        "chunk_text": chunk_text,
                        "review_decision": "",
                        "review_notes": "",
                    }
                )

                md_lines.append(f"- **{code}**: {desc} (confidence: {confidence})")
                md_lines.append(f"  Rationale: {rationale}")
                md_lines.append(f"  Evidence quote: “{quote}”")
                if page_label:
                    md_lines.append(f"  Chunk ID: {chunk_id} (page {page_label})")
                else:
                    md_lines.append(f"  Chunk ID: {chunk_id}")
                if chunk_text:
                    md_lines.append("  Chunk text:")
                    md_lines.append("  ```")
                    md_lines.append(chunk_text)
                    md_lines.append("  ```")
                else:
                    md_lines.append("  Chunk text: (missing)")
                md_lines.append("")

        md_lines.append("")

    # CSV output
    fieldnames = [
        "course",
        "code",
        "description",
        "confidence",
        "rationale",
        "chunk_id",
        "page",
        "quote",
        "chunk_text",
        "review_decision",
        "review_notes",
    ]
    with CSV_PATH.open("w", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)

    MD_PATH.write_text("\n".join(md_lines))

    print("Wrote", CSV_PATH)
    print("Wrote", MD_PATH)


if __name__ == "__main__":
    main()
