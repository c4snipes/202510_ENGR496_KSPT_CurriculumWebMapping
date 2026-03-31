#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../../.." && pwd)"

PROJECT_ID="${PROJECT_ID:-$(gcloud config get-value project 2>/dev/null || true)}"
REGION="${REGION:-us-central1}"
REPOSITORY="${REPOSITORY:-kspt-containers}"
IMAGE="${IMAGE:-kspt-ai-alignment}"
TAG="${TAG:-latest}"
JOB_NAME="${JOB_NAME:-kspt-ai-alignment}"
GEMINI_MODEL="${GEMINI_MODEL:-gemini-2.5-flash}"
GEMINI_FALLBACK_MODELS="${GEMINI_FALLBACK_MODELS:-gemini-2.5-flash-lite}"
GCS_OUTPUT_BUCKET="${GCS_OUTPUT_BUCKET:-}"
GCS_OUTPUT_PREFIX="${GCS_OUTPUT_PREFIX:-ai_alignment/outputs}"
ENV_FILE="${ENV_FILE:-${SCRIPT_DIR}/../.env}"

CREATE_BUCKET=false
GRANT_BUCKET_IAM=false
EXECUTE_JOB=true
SYNC_SECRET=true

usage() {
  cat <<'USAGE'
Usage: ./deploy.sh [options]

Options:
  --project-id <id>          GCP project id (default: active gcloud project)
  --region <region>          Cloud Run/Artifact Registry region (default: us-central1)
  --repository <name>        Artifact Registry repository (default: kspt-containers)
  --image <name>             Container image name (default: kspt-ai-alignment)
  --tag <tag>                Container tag (default: latest)
  --job <name>               Cloud Run Job name (default: kspt-ai-alignment)
  --model <name>             Gemini model env value (default: gemini-2.5-flash)
  --bucket <name>            GCS bucket for output uploads (optional)
  --prefix <path>            GCS prefix for outputs (default: ai_alignment/outputs)
  --env-file <path>          .env path for GEMINI_API_KEY sync (default: ../.env)
  --create-bucket            Create bucket if --bucket is set
  --grant-bucket-iam         Grant objectCreator to Cloud Run runtime service account
  --no-execute               Build and deploy job config, but do not execute
  --no-secret-sync           Do not sync GEMINI_API_KEY from .env to Secret Manager
  -h, --help                 Show this help
USAGE
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --project-id) PROJECT_ID="$2"; shift 2 ;;
    --region) REGION="$2"; shift 2 ;;
    --repository) REPOSITORY="$2"; shift 2 ;;
    --image) IMAGE="$2"; shift 2 ;;
    --tag) TAG="$2"; shift 2 ;;
    --job) JOB_NAME="$2"; shift 2 ;;
    --model) GEMINI_MODEL="$2"; shift 2 ;;
    --bucket) GCS_OUTPUT_BUCKET="$2"; shift 2 ;;
    --prefix) GCS_OUTPUT_PREFIX="$2"; shift 2 ;;
    --env-file) ENV_FILE="$2"; shift 2 ;;
    --create-bucket) CREATE_BUCKET=true; shift ;;
    --grant-bucket-iam) GRANT_BUCKET_IAM=true; shift ;;
    --no-execute) EXECUTE_JOB=false; shift ;;
    --no-secret-sync) SYNC_SECRET=false; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1"; usage; exit 1 ;;
  esac
done

if [[ -z "${PROJECT_ID}" ]]; then
  echo "Missing project id. Set with --project-id or 'gcloud config set project ...'."
  exit 1
fi

IMAGE_URI="${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPOSITORY}/${IMAGE}:${TAG}"
PROJECT_NUMBER="$(gcloud projects describe "${PROJECT_ID}" --format='value(projectNumber)')"
RUNTIME_SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"

echo "Project: ${PROJECT_ID}"
echo "Region: ${REGION}"
echo "Image: ${IMAGE_URI}"
echo "Job: ${JOB_NAME}"

if [[ "${SYNC_SECRET}" == "true" ]]; then
  if [[ ! -f "${ENV_FILE}" ]]; then
    echo "Missing env file: ${ENV_FILE}"
    exit 1
  fi
  if ! grep -q '^GEMINI_API_KEY=' "${ENV_FILE}"; then
    echo "GEMINI_API_KEY not found in ${ENV_FILE}"
    exit 1
  fi
  grep '^GEMINI_API_KEY=' "${ENV_FILE}" | cut -d= -f2- | \
    gcloud secrets create GEMINI_API_KEY --data-file=- >/dev/null 2>&1 || \
    grep '^GEMINI_API_KEY=' "${ENV_FILE}" | cut -d= -f2- | \
    gcloud secrets versions add GEMINI_API_KEY --data-file=- >/dev/null
  echo "Secret synced: GEMINI_API_KEY"
fi

if [[ -n "${GCS_OUTPUT_BUCKET}" ]]; then
  if [[ "${CREATE_BUCKET}" == "true" ]]; then
    gcloud storage buckets create "gs://${GCS_OUTPUT_BUCKET}" --location="${REGION}" || true
  fi
  if [[ "${GRANT_BUCKET_IAM}" == "true" ]]; then
    gcloud storage buckets add-iam-policy-binding "gs://${GCS_OUTPUT_BUCKET}" \
      --member="serviceAccount:${RUNTIME_SA}" \
      --role="roles/storage.objectCreator" >/dev/null
  fi
fi

echo "Building and pushing image..."
gcloud builds submit "${SCRIPT_DIR}" \
  --config "${SCRIPT_DIR}/cloudbuild.yaml" \
  --substitutions=_REGION="${REGION}",_REPOSITORY="${REPOSITORY}",_IMAGE="${IMAGE}",_TAG="${TAG}"

ENV_VARS="GEMINI_MODEL=${GEMINI_MODEL},GEMINI_FALLBACK_MODELS=${GEMINI_FALLBACK_MODELS}"
if [[ -n "${GCS_OUTPUT_BUCKET}" ]]; then
  ENV_VARS="${ENV_VARS},GCS_OUTPUT_BUCKET=${GCS_OUTPUT_BUCKET},GCS_OUTPUT_PREFIX=${GCS_OUTPUT_PREFIX}"
fi

if gcloud run jobs describe "${JOB_NAME}" --region "${REGION}" >/dev/null 2>&1; then
  echo "Updating job ${JOB_NAME}..."
  gcloud run jobs update "${JOB_NAME}" \
    --image "${IMAGE_URI}" \
    --region "${REGION}" \
    --set-env-vars "${ENV_VARS}" \
    --set-secrets GEMINI_API_KEY=GEMINI_API_KEY:latest >/dev/null
else
  echo "Creating job ${JOB_NAME}..."
  gcloud run jobs create "${JOB_NAME}" \
    --image "${IMAGE_URI}" \
    --region "${REGION}" \
    --set-env-vars "${ENV_VARS}" \
    --set-secrets GEMINI_API_KEY=GEMINI_API_KEY:latest >/dev/null
fi

if [[ "${EXECUTE_JOB}" == "true" ]]; then
  echo "Executing job ${JOB_NAME}..."
  gcloud run jobs execute "${JOB_NAME}" --region "${REGION}"
  echo "Tip: gcloud run jobs executions list --job ${JOB_NAME} --region ${REGION}"
fi
