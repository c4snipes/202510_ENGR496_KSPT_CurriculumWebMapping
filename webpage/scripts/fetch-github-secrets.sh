#!/bin/bash
# Fetch GitHub Secrets and export them for local development
# Uses the secret names: PUBLIC_FIREBASE_API_KEY, PUBLIC_FIREBASE_AUTH_DOMAIN, PUBLIC_FIREBASE_PROJECT_ID

set -e

REPO="colesnipes/202510_ENGR496_KSPT"

echo "🔐 Fetching Firebase configuration from GitHub Secrets..."
echo ""

# Check gh CLI
if ! command -v gh &> /dev/null; then
    echo "❌ GitHub CLI not installed"
    echo "📦 Install: brew install gh"
    exit 1
fi

# Check auth
if ! gh auth status &> /dev/null 2>&1; then
    echo "❌ Not authenticated"
    echo "🔑 Run: gh auth login"
    exit 1
fi

# GitHub Secrets API doesn't expose values for security
# Instead, trigger a workflow that outputs them
echo "⚠️  GitHub API doesn't expose secret values directly (security feature)"
echo ""
echo "✅ Verified these secrets exist in your repository:"
gh secret list --repo "$REPO" | grep -E "PUBLIC_FIREBASE_API_KEY|PUBLIC_FIREBASE_AUTH_DOMAIN|PUBLIC_FIREBASE_PROJECT_ID"
echo ""
echo "📋 To use these locally, you have two options:"
echo ""
echo "Option 1: Get values from Firebase Console"
echo "  → https://console.firebase.google.com/project/engr49x-kspt/settings/general"
echo "  → Copy the config values and set them:"
echo "     export PUBLIC_FIREBASE_API_KEY='your-key'"
echo "     export PUBLIC_FIREBASE_AUTH_DOMAIN='engr49x-kspt.firebaseapp.com'"
echo "     export PUBLIC_FIREBASE_PROJECT_ID='engr49x-kspt'"
echo "     npm run dev"
echo ""
echo "Option 2: Run this helper workflow:"
echo "  → gh workflow run show-firebase-config.yml"
echo "  → gh run list --workflow=show-firebase-config.yml"
echo "  → gh run view <run-id> --log"
