#!/usr/bin/env python3
"""Build a pretty HTML/PDF report from Final_Mapped_Output.json.

Creates:
- ai_alignment/final_mapped_pretty.html
- ai_alignment/final_mapped_pretty.pdf (if weasyprint is available)

Does not add any content not present in the JSON.
"""
from __future__ import annotations

import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parents[1]
SOURCE_JSON = ROOT / "Final_Mapped_Output.json"
HTML_PATH = ROOT / "ai_alignment" / "final_mapped_pretty.html"
PDF_PATH = ROOT / "ai_alignment" / "final_mapped_pretty.pdf"


def esc(text: str) -> str:
    return (
        str(text)
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )


def main() -> None:
    if not SOURCE_JSON.exists():
        raise SystemExit(f"Missing {SOURCE_JSON}")

    data = json.loads(SOURCE_JSON.read_text())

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
      max-width: 980px;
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
    .obj {
      border-left: 4px solid var(--accent);
      padding: 12px 16px;
      margin-top: 16px;
      background: #fbfdff;
    }
    .label { font-weight: 600; color: var(--muted); font-size: 12px; text-transform: uppercase; }
    .field { margin: 6px 0 10px 0; }
    .pill {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 999px;
      background: var(--accent-light);
      color: var(--accent);
      font-size: 12px;
      font-weight: 600;
      margin-right: 6px;
    }
    .list {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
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

    # Cover + guide
    html.append("<div class='page'>")
    html.append("<div class='cover'>")
    html.append("<h1>Final Mapped Output — Review</h1>")
    html.append("<div class='muted'>Generated from Final_Mapped_Output.json only.</div>")
    html.append("<div class='guide'>")
    html.append("<h2>How to Use This Report</h2>")
    html.append("<ul>")
    html.append("<li>Each course lists its objectives and any mapped CAPTE standards.</li>")
    html.append("<li>Bloom’s levels are shown as tags when present.</li>")
    html.append("<li>No additional inference has been added beyond the JSON content.</li>")
    html.append("</ul>")
    html.append("</div>")

    # TOC
    html.append("<h2>Courses</h2>")
    html.append("<div class='toc'>")
    def obj_sort_key(value: object) -> tuple[int, object]:
        s = str(value)
        if s.isdigit():
            return (0, int(s))
        return (1, s)

    for course_id in sorted(data.keys()):
        course = data[course_id]
        name = course.get("CourseName") or course_id
        anchor = esc(course_id).replace(" ", "-")
        html.append(f"<div><a href='#{anchor}'>{esc(name)}</a></div>")
    html.append("</div>")

    html.append("</div>")
    html.append("</div>")

    # Courses
    html.append("<div class='page'>")
    for course_id in sorted(data.keys()):
        course = data[course_id]
        name = course.get("CourseName") or course_id
        course_label = f"{name} ({course_id})" if name != course_id else course_id
        anchor = esc(course_id).replace(" ", "-")

        html.append(f"<div class='course' id='{anchor}'>")
        html.append(f"<h2>{esc(course_label)}</h2>")

        objectives = course.get("Objectives", {})
        for obj_id in sorted(objectives.keys(), key=obj_sort_key):
            obj = objectives[obj_id]
            desc = obj.get("Description", "")
            blooms = obj.get("BloomsLevel", [])
            standards = obj.get("CAPTEStandards", [])

            html.append("<div class='obj'>")
            html.append(f"<div class='label'>Objective {esc(obj_id)}</div>")
            html.append(f"<div class='field'>{esc(desc)}</div>")

            if blooms:
                html.append("<div class='label'>Bloom’s Level</div>")
                html.append("<div class='list'>" + "".join([f"<span class='pill'>{esc(b)}</span>" for b in blooms]) + "</div>")

            if standards:
                html.append("<div class='label'>CAPTE Standards</div>")
                html.append("<div class='list'>" + "".join([f"<span class='pill'>{esc(s)}</span>" for s in standards]) + "</div>")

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
