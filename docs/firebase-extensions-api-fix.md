# Firebase Extensions API Permission Fix

## Problem
Even after removing firestore:rules and storage from the deploy command, deployment still fails with:
```
Error: Request to https://firebaseextensions.googleapis.com/v1beta/projects/engr49x-kspt/instances?pageSize=100&pageToken= had HTTP Error: 403, The caller does not have permission
```

## Root Cause
Firebase CLI **always** checks for installed extensions during deployment, regardless of what targets you're deploying. Even when deploying only hosting and functions, Firebase CLI queries the Extensions API.

## Solution
The service account needs **Firebase Extensions Viewer** permissions to query installed extensions.

### Option 1: Using Google Cloud Console (Easiest)

1. **Go to IAM Page**:
   https://console.cloud.google.com/iam-admin/iam?project=engr49x-kspt

2. **Find the Service Account**:
   Look for: `firebase-adminsdk-fbsvc@engr49x-kspt.iam.gserviceaccount.com`

3. **Edit Permissions**:
   - Click the pencil icon (✏️) next to the service account
   - Click "+ ADD ANOTHER ROLE"
   - Search for: **Firebase Extensions API Service Agent**
   - Or use: **Firebase Admin** (includes Extensions permissions)
   - Click "SAVE"

### Option 2: Using gcloud CLI

```bash
# Add Firebase Extensions API Service Agent role
gcloud projects add-iam-policy-binding engr49x-kspt \
  --member="serviceAccount:firebase-adminsdk-fbsvc@engr49x-kspt.iam.gserviceaccount.com" \
  --role="roles/firebaseextensions.serviceAgent"
```

### Option 3: Use Firebase Admin Role (Simplest)

The `firebase-adminsdk-fbsvc` service account already has many Firebase roles. Adding **Firebase Admin** role consolidates all permissions:

```bash
gcloud projects add-iam-policy-binding engr49x-kspt \
  --member="serviceAccount:firebase-adminsdk-fbsvc@engr49x-kspt.iam.gserviceaccount.com" \
  --role="roles/firebase.admin"
```

## No Service Account Key Update Needed

The existing `GOOGLE_APPLICATION_CREDENTIALS` secret in GitHub should still work - we're just adding permissions to the service account, not changing the key.

## Testing

After adding permissions, manually trigger the deployment:

```bash
gh workflow run deploy.yml --ref main
```

Watch the deployment:
```bash
gh run watch <run-id>
```

## Expected Success
```
✔ functions: required API cloudfunctions.googleapis.com is enabled
✔ functions: required API cloudbuild.googleapis.com is enabled
✔ artifactregistry: required API artifactregistry.googleapis.com is enabled
✔ extensions: required API firebaseextensions.googleapis.com is enabled
✔ Deploy complete!

Hosting URL: https://engr49x-kspt.web.app
Functions deployed: api
```
