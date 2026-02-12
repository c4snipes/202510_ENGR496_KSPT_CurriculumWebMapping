#!/usr/bin/env python3
"""Build a prettier, reviewer-friendly HTML/PDF from Gemini outputs.

Creates:
- ai_alignment/review_report_pretty.html
- ai_alignment/review_report_pretty.pdf (if weasyprint is installed)

This does NOT modify existing reports.
"""
from __future__ import annotations

import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parents[1]
INPUT_DIR = ROOT / "ai_alignment" / "inputs"
OUTPUT_DIR = ROOT / "ai_alignment" / "outputs"
HTML_PATH = ROOT / "ai_alignment" / "review_report_pretty.html"
PDF_PATH = ROOT / "ai_alignment" / "review_report_pretty.pdf"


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


def esc(text: str) -> str:
    return (
        text.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )


def main() -> None:
    chunk_maps = load_inputs()
    outputs = load_outputs()

    courses = sorted(outputs, key=lambda d: d.get("course", ""))

    css = """
    :root {
      --ink: #1d232a;
      --muted: #5f6b7a;
      --bg: #f7f8fa;
      --card: #ffffff;
      --accent: #2a6f97;
      --accent-light: #e8f1f7;
      --border: #d9dee5;
    }
    * { box-sizing: border-box; }
    body {
      font-family: "Helvetica Neue", Helvetica, Arial, sans-serif;
      color: var(--ink);
      margin: 0;
      background: var(--bg);
    }
    .page {
      max-width: 900px;
      margin: 24px auto 48px auto;
      padding: 0 20px;
    }
    .cover {
      background: linear-gradient(135deg, #ffffff, #eef4f9);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 32px;
    }
    h1 { margin: 0 0 8px 0; font-size: 28px; color: var(--accent); }
    h2 { margin: 24px 0 8px 0; font-size: 20px; }
    h3 { margin: 16px 0 8px 0; font-size: 16px; color: var(--accent); }
    .muted { color: var(--muted); }
    .toc { margin-top: 16px; columns: 2; column-gap: 32px; }
    .toc a { color: var(--accent); text-decoration: none; }
    .guide {
      background: #fff;
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 20px;
      margin-top: 20px;
    }
    .course {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 20px;
      margin-top: 24px;
      box-shadow: 0 1px 2px rgba(0,0,0,0.04);
      page-break-inside: avoid;
    }
    .std {
      border-left: 4px solid var(--accent);
      padding: 12px 16px;
      margin-top: 16px;
      background: #fbfdff;
    }
    .label { font-weight: 600; color: var(--muted); font-size: 12px; text-transform: uppercase; }
    .field { margin: 6px 0 10px 0; }
    .confidence {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 999px;
      background: var(--accent-light);
      color: var(--accent);
      font-size: 12px;
      font-weight: 600;
    }
    .evidence {
      background: #fff;
      border: 1px dashed var(--border);
      border-radius: 10px;
      padding: 10px 12px;
      margin-top: 10px;
    }
    .quote { font-style: italic; }
    .chunk {
      white-space: pre-wrap;
      background: #f6f8fb;
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px;
      margin-top: 6px;
      font-size: 12px;
    }
    .review {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
      margin-top: 12px;
      font-size: 12px;
    }
    .review .box {
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 8px;
      min-height: 40px;
      background: #fff;
    }
    @media print {
      body { background: #fff; }
      .page { margin: 0; }
      .course { box-shadow: none; }
      .cover { page-break-after: always; }
    }
    """

    html = ["<!doctype html>", "<html>", "<head>"]
    html.append("<meta charset='utf-8'>")
    html.append(f"<style>{css}</style>")
    html.append("</head><body>")

    html.append("<div class='page'>")
    html.append("<div class='cover'>")
    html.append("<h1>CAPTE Standard 7 Alignment Review</h1>")
    html.append("<div class='muted'>Generated from Gemini outputs with cited evidence chunks.</div>")
    html.append("<div class='guide'>")
    html.append("<h2>How to Use This Report</h2>")
    html.append("<ul>")
    html.append("<li>Each course has one or more matched standards.</li>")
    html.append("<li>The rationale is a short explanation for why the standard was matched.</li>")
    html.append("<li>Evidence quotes are verbatim from the chunk text shown below them.</li>")
    html.append("<li>Use the chunk text to verify context before approving or denying.</li>")
    html.append("<li>Page numbers are approximate when provided.</li>")
    html.append("</ul>")
    html.append("</div>")

    html.append("<h2>Courses</h2>")
    html.append("<div class='toc'>")
    for data in courses:
        course = esc(data.get("course", "(unknown course)"))
        anchor = esc(data.get("_output_stem", course)).replace(" ", "-")
        html.append(f"<div><a href='#{anchor}'>{course}</a></div>")
    html.append("</div>")

    html.append("</div>")
    html.append("</div>")

    html.append("<div class='page'>")
    for data in courses:
        course_raw = data.get("course", "(unknown course)")
        course = esc(course_raw)
        anchor = esc(data.get("_output_stem", course_raw)).replace(" ", "-")
        chunk_map = (
            chunk_maps.get(course_raw)
            or chunk_maps.get(data.get("_output_stem", ""))
            or {}
        )

        html.append(f"<div class='course' id='{anchor}'>")
        html.append(f"<h2>{course}</h2>")

        for match in data.get("matched_standards", []):
            code = esc(match.get("code", ""))
            desc = esc(match.get("description", ""))
            confidence = esc(match.get("confidence", ""))
            rationale = esc(match.get("rationale", ""))

            html.append("<div class='std'>")
            html.append(f"<div class='label'>Standard</div><div class='field'><strong>{code}</strong> — {desc}</div>")
            html.append(f"<div class='label'>Confidence</div><div class='field'><span class='confidence'>{confidence}</span></div>")
            html.append(f"<div class='label'>Rationale</div><div class='field'>{rationale}</div>")

            evidence = match.get("evidence", [])
            if not evidence:
                html.append("<div class='evidence'><div class='muted'>No evidence provided.</div></div>")
            else:
                for idx, ev in enumerate(evidence, start=1):
                    chunk_id = ev.get("chunk_id", "")
                    quote = esc(ev.get("quote", ""))
                    chunk_info = chunk_map.get(chunk_id, {})
                    page = chunk_info.get("page")
                    page_label = "" if page is None else f"(approx page {page})"
                    chunk_text = esc(chunk_info.get("text", ""))

                    html.append("<div class='evidence'>")
                    html.append(f"<div class='label'>Evidence {idx}</div>")
                    html.append(f"<div class='quote'>\"{quote}\"</div>")
                    html.append(f"<div class='muted'>Chunk {idx} ID: {esc(chunk_id)} {page_label}</div>")
                    if chunk_text:
                        html.append(f"<div class='chunk'>{chunk_text}</div>")
                    html.append("</div>")

            html.append("<div class='review'>")
            html.append("<div class='box'><div class='label'>Reviewer decision</div>Approve / Deny / Needs more evidence</div>")
            html.append("<div class='box'><div class='label'>Reviewer notes</div></div>")
            html.append("</div>")

            html.append("</div>")

        html.append("</div>")

    html.append("</div>")
    html.append("</body></html>")

    HTML_PATH.write_text("\n".join(html))
    print("Wrote", HTML_PATH)

    try:
        from weasyprint import HTML  # type: ignore

        HTML(filename=str(HTML_PATH)).write_pdf(str(PDF_PATH))
        print("Wrote", PDF_PATH)
        return
    except Exception:
        pass

    # Fallback to system weasyprint CLI (brew install weasyprint)
    try:
        import subprocess

        subprocess.run(
            ["/opt/homebrew/bin/weasyprint", str(HTML_PATH), str(PDF_PATH)],
            check=True,
        )
        print("Wrote", PDF_PATH)
    except Exception:
        print("weasyprint not available. Install it to generate PDF.")


if __name__ == "__main__":
    main()
