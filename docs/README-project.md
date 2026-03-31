# KSPT - Accreditation Tracking System Runbook

[![Build](https://github.com/RBASOE-Class-Projects/202510_ENGR496_KSPT/actions/workflows/build.yml/badge.svg)](https://github.com/RBASOE-Class-Projects/202510_ENGR496_KSPT/actions/workflows/build.yml)
[![Deploy](https://github.com/RBASOE-Class-Projects/202510_ENGR496_KSPT/actions/workflows/deploy.yml/badge.svg)](https://github.com/RBASOE-Class-Projects/202510_ENGR496_KSPT/actions/workflows/deploy.yml)
[![Health](https://github.com/RBASOE-Class-Projects/202510_ENGR496_KSPT/actions/workflows/health.yml/badge.svg)](https://github.com/RBASOE-Class-Projects/202510_ENGR496_KSPT/actions/workflows/health.yml)
[![Triage](https://github.com/RBASOE-Class-Projects/202510_ENGR496_KSPT/actions/workflows/triage.yml/badge.svg)](https://github.com/RBASOE-Class-Projects/202510_ENGR496_KSPT/actions/workflows/triage.yml)

This document is the operational runbook for local testing, admin uploads, and automated AI alignment processing in Google Cloud.

## Links

- **Live Site**: <https://engr49x-kspt.web.app/>
- **Setup Guide**: [SETUP.md](SETUP.md)
- **Architecture**: [CLAUDE.md](CLAUDE.md)
- **AI Alignment Docs**: [AI/AI analysis/ai_alignment/README.md](../AI/AI%20analysis/ai_alignment/README.md)

## Local Development

### Prerequisites

- Node.js `20+` for frontend checks (`22` recommended for `functions/` compatibility)
- npm
- Firebase CLI (`firebase-tools`)
- Optional for cloud commands: `gcloud` (or use Cloud Shell)

### Install dependencies

```bash
npm --prefix webpage ci
npm --prefix functions ci
```

### Frontend Firebase config (`webpage/.env.local`)

Create:

```env
PUBLIC_FIREBASE_API_KEY=AIza...
PUBLIC_FIREBASE_AUTH_DOMAIN=engr49x-kspt.firebaseapp.com
PUBLIC_FIREBASE_PROJECT_ID=engr49x-kspt
```

Get values from Firebase Console -> Project settings -> General -> Your apps (Web app) -> SDK config.

### Start frontend

```bash
npm --prefix webpage run dev
```

### Local checks

```bash
npm --prefix webpage run check
node --check functions/index.js
```

### Start local functions for upload testing

Run the Functions emulator without `KSPT_LOCAL_UPLOAD_MODE` when you want to test the
full branch wiring against the real Firebase project:

```bash
FUNCTIONS_DISCOVERY_TIMEOUT=30 firebase emulators:start --only functions
```

In this default emulator mode:

- Firestore writes go to the real `Admin_Uploads` collection
- uploaded files go to the real Cloud Storage bucket under `admin_uploads/...`
- the Cloud Run job `kspt-ai-alignment` is triggered normally

If you want filesystem-only testing instead, opt in explicitly:

```bash
KSPT_LOCAL_UPLOAD_MODE=1 FUNCTIONS_DISCOVERY_TIMEOUT=30 firebase emulators:start --only functions
```

That mode keeps uploads under `.local-admin-uploads/` and logs under `.local-ai-logs/`
instead of writing to Firebase/GCS.

## Secret Handling

- Store local secret files in `.secrets/`
- Do not commit service-account JSON files
- Service-account JSON is server/admin use only, not frontend `.env.local`

## Admin Upload Feature

Admin page supports uploading `.pdf`, `.docx`, and `.doc` files.

### UI behavior

- Route: `/admin`
- Button: `Select Files` + `Submit PDF/DOCX/DOC`
- Max size: `10MB` per file
- Allowed types are validated in frontend and backend

### Backend API behavior (`POST /admin/uploads`)

1. Validates file extension and size
2. Stores file in Cloud Storage under `admin_uploads/...`
3. Creates Firestore document in `Admin_Uploads`
4. Triggers Cloud Run Job `kspt-ai-alignment` automatically
5. Saves trigger result fields in Firestore:
   - `analysis_status`
   - `analysis_operation_name`
   - `analysis_error`
   - `analysis_updated_at`

## Automated AI Analysis Flow (24/7 Wiring)

After a valid admin upload:

1. Cloud Function triggers Cloud Run Job `kspt-ai-alignment`
2. Job runs `AI/AI analysis/ai_alignment/run_gemini.py`
3. Runner reads uploaded file directly from GCS using env overrides:
   - `ADMIN_UPLOAD_BUCKET`
   - `ADMIN_UPLOAD_TARGET_PATH`
4. Runner performs prompt/chunk generation in-memory
5. Gemini output JSON is uploaded to:
   - `gs://<GCS_OUTPUT_BUCKET>/<GCS_OUTPUT_PREFIX>/<timestamp>/`

Runner supports `.pdf`, `.docx`, and `.doc` (DOC uses `antiword` in container).

## Deployment Steps

### 1. Deploy Functions API

```bash
firebase login
firebase use engr49x-kspt
firebase deploy --only functions
```

### 2. Rebuild and update AI job image

```bash
gcloud builds submit "AI/AI analysis/ai_alignment" \
  --config "AI/AI analysis/ai_alignment/cloudbuild.yaml" \
  --substitutions=_REGION=us-central1,_REPOSITORY=kspt-containers,_IMAGE=kspt-ai-alignment,_TAG=latest \
  --project engr49x-kspt

gcloud run jobs update kspt-ai-alignment \
  --image us-central1-docker.pkg.dev/engr49x-kspt/kspt-containers/kspt-ai-alignment:latest \
  --region us-central1 \
  --project engr49x-kspt \
  --set-env-vars GEMINI_MODEL=gemini-2.5-flash,GEMINI_FALLBACK_MODELS=gemini-2.5-flash-lite \
  --set-secrets GEMINI_API_KEY=GEMINI_API_KEY:latest
```

### 3. (If needed) increase timeout

```bash
gcloud run jobs update kspt-ai-alignment \
  --region us-central1 \
  --project engr49x-kspt \
  --task-timeout=3600s \
  --max-retries=0
```

## Verification Checklist

### Upload path

- Admin UI shows upload success
- Firestore `Admin_Uploads` has new document
- Cloud Storage has file under `admin_uploads/...`

### AI trigger path

- `Admin_Uploads.analysis_status` becomes `triggered`
- Cloud Run Jobs has new execution under `kspt-ai-alignment`
- Output JSON appears in `gs://<GCS_OUTPUT_BUCKET>/<GCS_OUTPUT_PREFIX>/<timestamp>/`

## Google Cloud Console Locations

- Cloud Run Jobs: `kspt-ai-alignment` (region `us-central1`)
- Artifact Registry repo: `kspt-containers`
- Cloud Build history: image build status
- Firestore: collection `Admin_Uploads`
- Cloud Storage: `admin_uploads/` and `ai_alignment/outputs/`

## Required IAM

- Cloud Functions runtime service account: permission to run Cloud Run jobs (`run.jobs.run`)
- Cloud Run job runtime service account:
  - `roles/storage.objectViewer` (read uploaded files)
  - `roles/storage.objectCreator` (write analysis outputs)

## Troubleshooting

### `Missing Firebase configuration` in local frontend

Set `webpage/.env.local` with `PUBLIC_FIREBASE_*` values and restart dev server.

### `zsh: command not found: gcloud`

Use Google Cloud Shell in the console, or install gcloud locally.

### Upload works but no AI run starts

Check `Admin_Uploads.analysis_status` and `analysis_error`; verify Functions deploy is current and IAM grants are correct.

### Upload works but file only appears in `.local-admin-uploads/`

The emulator was started with `KSPT_LOCAL_UPLOAD_MODE=1`.
Restart it without that variable if you want the upload to hit real Firestore and Cloud Storage.

### Cloud Run execution times out

Increase job timeout (example `--task-timeout=3600s`) and set retries appropriately.

### Gemini returns `429` mentioning quota/free tier

For this project, prefer `GEMINI_MODEL=gemini-2.5-flash` and keep
`GEMINI_FALLBACK_MODELS=gemini-2.5-flash-lite` on the Cloud Run job.
The repo's model validation notes show `gemini-2.5-pro` is the model most likely
to hit quota blocks for the current Gemini API key/project.
