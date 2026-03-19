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
- Optional: `GEMINI_FALLBACK_MODELS` as a comma-separated list (for example `gemini-2.5-flash-lite`)
- Optional for cloud persistence:
  - `GCS_OUTPUT_BUCKET` (bucket name)
  - `GCS_OUTPUT_PREFIX` (defaults to `ai_alignment/outputs`)

Run:
```bash
python3 ai_alignment/run_gemini.py
```

Outputs are written to:
- `ai_alignment/outputs/*.json`
- If `GCS_OUTPUT_BUCKET` is set, outputs are also uploaded to:
  - `gs://<GCS_OUTPUT_BUCKET>/<GCS_OUTPUT_PREFIX>/<timestamp>/*.json`

## Automated upload-to-analysis flow (admin uploads)
The admin UI upload button posts files to `/admin/uploads`, which now:
- Stores the file in Cloud Storage (`admin_uploads/...`)
- Creates an `Admin_Uploads` Firestore document
- Triggers Cloud Run Job `kspt-ai-alignment` automatically

For local branch testing with the Functions emulator:
- default emulator behavior now writes to the real Firebase project and triggers the real Cloud Run job
- set `KSPT_LOCAL_UPLOAD_MODE=1` only when you want filesystem-only testing under `.local-admin-uploads/`

The job runs `run_gemini.py` in "admin upload mode" when these env vars are set:
- `ADMIN_UPLOAD_BUCKET`
- `ADMIN_UPLOAD_TARGET_PATH` (specific uploaded file path)

In this mode, the runner:
- Downloads the uploaded file from GCS
- Generates chunks/prompt in memory
- Calls Gemini
- Uploads output JSON to `gs://<GCS_OUTPUT_BUCKET>/<GCS_OUTPUT_PREFIX>/<timestamp>/`

Notes:
- Automated mode supports `.pdf`, `.docx`, and `.doc`.
- `.doc` parsing uses `antiword` (included in the Docker image).

Required IAM:
- Cloud Functions runtime service account needs permission to run Cloud Run jobs (`run.jobs.run`).
- Cloud Run job runtime service account needs both read and write access on the bucket (for example: `roles/storage.objectViewer` and `roles/storage.objectCreator`).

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
  --set-env-vars GEMINI_MODEL=gemini-2.5-flash,GEMINI_FALLBACK_MODELS=gemini-2.5-flash-lite,GCS_OUTPUT_BUCKET=YOUR_BUCKET,GCS_OUTPUT_PREFIX=ai_alignment/outputs \
  --set-secrets GEMINI_API_KEY=GEMINI_API_KEY:latest

gcloud run jobs execute kspt-ai-alignment --region us-central1
```

Build with `cloudbuild.yaml` (recommended):
```bash
gcloud builds submit "AI/AI analysis/ai_alignment" \
  --config "AI/AI analysis/ai_alignment/cloudbuild.yaml" \
  --substitutions=_REGION=us-central1,_REPOSITORY=kspt-containers,_IMAGE=kspt-ai-alignment,_TAG=latest
```

One-command deploy script:
```bash
cd "AI/AI analysis/ai_alignment"
bash deploy.sh --bucket YOUR_BUCKET --create-bucket --grant-bucket-iam
```

Script behavior:
- Syncs `GEMINI_API_KEY` from `../.env` to Secret Manager
- Builds/pushes image with Cloud Build
- Creates or updates Cloud Run Job
- Executes the job

Useful variants:
```bash
# Deploy without executing:
bash deploy.sh --bucket YOUR_BUCKET --no-execute

# Deploy without GCS upload:
bash deploy.sh

# Show all options:
bash deploy.sh --help
```

Future redeploy workflow (build -> update -> execute -> logs):
```bash
# From repo root:
gcloud builds submit "AI/AI analysis/ai_alignment" \
  --config "AI/AI analysis/ai_alignment/cloudbuild.yaml" \
  --substitutions=_REGION=us-central1,_REPOSITORY=kspt-containers,_IMAGE=kspt-ai-alignment,_TAG=latest

gcloud run jobs update kspt-ai-alignment \
  --image us-central1-docker.pkg.dev/engr49x-kspt/kspt-containers/kspt-ai-alignment:latest \
  --region us-central1 \
  --set-env-vars GEMINI_MODEL=gemini-2.5-flash,GEMINI_FALLBACK_MODELS=gemini-2.5-flash-lite,GCS_OUTPUT_BUCKET=YOUR_BUCKET,GCS_OUTPUT_PREFIX=ai_alignment/outputs \
  --set-secrets GEMINI_API_KEY=GEMINI_API_KEY:latest

gcloud run jobs execute kspt-ai-alignment --region us-central1
gcloud run jobs executions list --job kspt-ai-alignment --region us-central1
gcloud run jobs executions describe EXECUTION_NAME --region us-central1
gcloud run jobs executions logs read EXECUTION_NAME --region us-central1
```

Cloud Run service account permissions for GCS upload:
```bash
gcloud storage buckets create gs://YOUR_BUCKET --location=us-central1

gcloud storage buckets add-iam-policy-binding gs://YOUR_BUCKET \
  --member="serviceAccount:893327148641-compute@developer.gserviceaccount.com" \
  --role="roles/storage.objectCreator"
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
