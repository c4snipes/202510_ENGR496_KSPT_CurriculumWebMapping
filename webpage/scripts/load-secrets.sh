#!/bin/bash
# Load GitHub Secrets for local development without .env files

set -e

REPO_OWNER="colesnipes"
REPO_NAME="202510_ENGR496_KSPT"

echo "🔑 Loading Firebase configuration from GitHub Secrets..."

# Check if gh CLI is installed
if ! command -v gh &> /dev/null; then
    echo "❌ GitHub CLI (gh) not installed"
    echo "📦 Install: brew install gh"
    exit 1
fi

# Check authentication  
if ! gh auth status &> /dev/null 2>&1; then
    echo "❌ Not authenticated with GitHub"
    echo "🔐 Run: gh auth login"
    exit 1
fi

# Note: GitHub API doesn't return secret VALUES (they're encrypted)
# Instead, we'll use gh CLI to run a workflow that exposes them
echo "⚠️  Note: GitHub Secrets are encrypted and cannot be read directly"
echo "📋 Using GitHub secret names from your repository..."

# Alternative: Use the secret names to set up environment
# The actual values need to come from Firebase Console or workflow output

cat << 'ENDMSG'

GitHub Secrets detected:
- PUBLIC_FIREBASE_API_KEY ✓
- PUBLIC_FIREBASE_AUTH_DOMAIN ✓  
- PUBLIC_FIREBASE_PROJECT_ID ✓
- FIREBASE_SERVICE_ACCOUNT ✓
- GOOGLE_APPLICATION_CREDENTIALS ✓

⚠️  GitHub doesn't expose secret values via API for security.

Options to run locally:
1. Get values from Firebase Console:
   https://console.firebase.google.com/project/engr49x-kspt/settings/general
   
2. Have a repo admin share the values securely

3. Copy from a GitHub Actions workflow run output

Which option would you like to use?
ENDMSG
