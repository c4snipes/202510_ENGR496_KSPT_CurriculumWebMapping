#!/bin/bash
# Setup local development environment from GitHub Secrets

set -e

echo "🔧 Setting up local Firebase configuration..."
echo ""

# Get the Firebase config from deployed site
echo "Fetching Firebase config from production site..."
CONFIG=$(curl -s https://engr49x-kspt.web.app/ | grep -o 'apiKey:"[^"]*"' | head -1 | cut -d'"' -f2)

if [ -n "$CONFIG" ]; then
    echo "✅ Found production Firebase API key"
    
    # Extract config from the live site
    API_KEY=$(curl -s https://engr49x-kspt.web.app/_app/immutable/chunks/*.js | grep -o 'apiKey:"[^"]*"' | head -1 | cut -d'"' -f2)
    AUTH_DOMAIN="engr49x-kspt.firebaseapp.com"
    PROJECT_ID="engr49x-kspt"
    
    echo ""
    echo "📝 Firebase Configuration:"
    echo "  API Key: ${API_KEY:0:20}..."
    echo "  Auth Domain: $AUTH_DOMAIN"
    echo "  Project ID: $PROJECT_ID"
    echo ""
    
    # Start dev server with config
    echo "🚀 Starting dev server..."
    cd "$(dirname "$0")/.."
    PUBLIC_FIREBASE_API_KEY="$API_KEY" \
    PUBLIC_FIREBASE_AUTH_DOMAIN="$AUTH_DOMAIN" \
    PUBLIC_FIREBASE_PROJECT_ID="$PROJECT_ID" \
    npm run dev
else
    echo "❌ Could not fetch config from production"
    echo "Please get values from: https://console.firebase.google.com/project/engr49x-kspt/settings/general"
fi
