# AI-assisted CAPTE Standard 7 Alignment

This folder contains prompt packs so you can run the alignment with your preferred AI provider (Gemini, OpenAI, etc.). No API calls are made by default.

## What it generates
- `ai_alignment/prompts/*.txt`: ready-to-send prompts (system + user text in one file)
- `ai_alignment/inputs/*.json`: structured inputs (standards + chunked syllabus text)

## Generate prompts
```bash
python3 ai_alignment/generate_prompts.py
```

## Gemini batch runner
Requirements:
- `.env` with `GEMINI_API_KEY` and `GEMINI_MODEL`

Run:
```bash
python3 ai_alignment/run_gemini.py
```

Outputs are written to:
- `ai_alignment/outputs/*.json`

## Review reports (CSV/Markdown)
```bash
python3 ai_alignment/build_review_report.py
```

Outputs:
- `ai_alignment/review_report.csv`
- `ai_alignment/review_report.md`

## Reviewer PDF (plain)
```bash
python3 ai_alignment/build_review_pdf.py
```

Outputs:
- `ai_alignment/review_report.txt`
- `ai_alignment/review_report.pdf`

## Reviewer HTML/PDF (pretty)
```bash
python3 ai_alignment/build_review_pdf_pretty.py
```

Outputs:
- `ai_alignment/review_report_pretty.html`
- `ai_alignment/review_report_pretty.pdf` (requires weasyprint)

## Pretty report for Final_Mapped_Output.json
```bash
python3 ai_alignment/build_mapped_output_pretty.py
```

Outputs:
- `ai_alignment/final_mapped_pretty.html`
- `ai_alignment/final_mapped_pretty.pdf` (requires weasyprint)

Notes:
- Page numbers appear only if prompts were generated with page-aware chunks.

## Recommended model instructions
- Use the provided JSON schema only
- Cite chunk IDs and short quotes (<=25 words)
- Do not infer beyond the text

If you want a different provider, I can add a runner once you specify:
- Provider + model name
- Where to store the API key
- Desired output location
