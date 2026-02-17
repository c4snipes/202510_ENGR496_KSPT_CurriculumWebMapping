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

## Docker (for Google Cloud hosting)
This folder includes a Docker setup focused on the analysis pipeline.

Build image from this folder:
```bash
cd "AI/AI analysis/ai_alignment"
docker build -t kspt-ai-alignment:latest .
```

Run Gemini analysis in Docker:
```bash
docker run --rm \
  --env-file "../.env" \
  -v "$(pwd):/app/ai_alignment" \
  kspt-ai-alignment:latest
```

Notes:
- Default container command runs `python /app/ai_alignment/run_gemini.py`.
- If you need prompt generation first, run:
```bash
docker run --rm -v "$(pwd):/app/ai_alignment" kspt-ai-alignment:latest python /app/ai_alignment/generate_prompts.py
```

Example Cloud Run Job flow:
```bash
gcloud builds submit --tag us-central1-docker.pkg.dev/PROJECT_ID/REPO/kspt-ai-alignment:latest "AI/AI analysis/ai_alignment"

gcloud run jobs create kspt-ai-alignment \
  --image us-central1-docker.pkg.dev/PROJECT_ID/REPO/kspt-ai-alignment:latest \
  --region us-central1 \
  --set-env-vars GEMINI_MODEL=gemini-2.5-pro \
  --set-secrets GEMINI_API_KEY=GEMINI_API_KEY:latest

gcloud run jobs execute kspt-ai-alignment --region us-central1
```

Build with `cloudbuild.yaml` (recommended):
```bash
gcloud builds submit "AI/AI analysis/ai_alignment" \
  --config "AI/AI analysis/ai_alignment/cloudbuild.yaml" \
  --substitutions=_REGION=us-central1,_REPOSITORY=kspt-containers,_IMAGE=kspt-ai-alignment,_TAG=latest
```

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
