#!/bin/bash
# Automatically fetch GitHub Secrets and start dev server

set -e

REPO="colesnipes/202510_ENGR496_KSPT"
WORKFLOW="show-firebase-config.yml"

echo "🚀 Starting development with GitHub Secrets..."
echo ""

# Check gh CLI
if ! command -v gh &> /dev/null; then
    echo "❌ GitHub CLI not installed. Install: brew install gh"
    exit 1
fi

# Check auth
if ! gh auth status &> /dev/null 2>&1; then
    echo "❌ Not authenticated. Run: gh auth login"
    exit 1
fi

echo "📤 Triggering workflow to expose secrets..."
gh workflow run "$WORKFLOW" --repo "$REPO"

echo "⏳ Waiting for workflow to start..."
sleep 3

echo "🔍 Getting latest workflow run..."
RUN_ID=$(gh run list --workflow="$WORKFLOW" --repo "$REPO" --limit 1 --json databaseId --jq '.[0].databaseId')

if [ -z "$RUN_ID" ]; then
    echo "❌ Could not find workflow run"
    exit 1
fi

echo "⏳ Waiting for workflow to complete (run ID: $RUN_ID)..."
gh run watch "$RUN_ID" --repo "$REPO" --exit-status

echo "📥 Fetching secrets from workflow output..."
LOGS=$(gh run view "$RUN_ID" --repo "$REPO" --log)

# Extract the export commands from logs
API_KEY=$(echo "$LOGS" | grep "PUBLIC_FIREBASE_API_KEY=" | sed "s/.*PUBLIC_FIREBASE_API_KEY='\([^']*\)'.*/\1/")
AUTH_DOMAIN=$(echo "$LOGS" | grep "PUBLIC_FIREBASE_AUTH_DOMAIN=" | sed "s/.*PUBLIC_FIREBASE_AUTH_DOMAIN='\([^']*\)'.*/\1/")
PROJECT_ID=$(echo "$LOGS" | grep "PUBLIC_FIREBASE_PROJECT_ID=" | sed "s/.*PUBLIC_FIREBASE_PROJECT_ID='\([^']*\)'.*/\1/")

if [ -z "$API_KEY" ] || [ -z "$AUTH_DOMAIN" ] || [ -z "$PROJECT_ID" ]; then
    echo "❌ Failed to extract secrets from workflow"
    echo "Workflow logs:"
    echo "$LOGS"
    exit 1
fi

echo "✅ Secrets retrieved successfully!"
echo ""
echo "🔥 Starting dev server with Firebase config..."

cd "$(dirname "$0")/.."
PUBLIC_FIREBASE_API_KEY="$API_KEY" \
PUBLIC_FIREBASE_AUTH_DOMAIN="$AUTH_DOMAIN" \
PUBLIC_FIREBASE_PROJECT_ID="$PROJECT_ID" \
npm run dev
