# Firebase API Permissions Fix

## ✅ RESOLVED - Deployment Successful!

**Status**: All issues fixed, deployments working as of 2026-01-18

**Live site**: https://engr49x-kspt.web.app
**API endpoint**: https://us-central1-engr49x-kspt.cloudfunctions.net/api

**Final solution**:
1. Updated service account key in GitHub secret `GOOGLE_APPLICATION_CREDENTIALS`
2. Enabled Cloud Billing API in Google Cloud Console

---

## Problems Encountered

### 1. Extensions API 403 Error (RESOLVED ✅)
```
Error: Request to https://firebaseextensions.googleapis.com/v1beta/projects/engr49x-kspt/instances?pageSize=100&pageToken= had HTTP Error: 403, The caller does not have permission
```

**Root Cause**: Firebase CLI **always** checks for installed extensions during deployment, regardless of what targets you're deploying. Even when deploying only hosting and functions, Firebase CLI queries the Extensions API.

**Resolution**: Updated service account key in GitHub secrets. The service account already had Firebase Admin role (which includes Extensions API permissions), but the key was outdated.

### 2. Cloud Billing API 403 Error (RESOLVED ✅)
```
Error: Request to https://cloudbilling.googleapis.com/v1/projects/engr49x-kspt/billingInfo had HTTP Error: 403, Cloud Billing API has not been used in project 893327148641 before or it is disabled.
```

**Root Cause**: Firebase CLI checks Cloud Billing API during deployment setup. This API needs to be enabled in the Google Cloud project.

## Solutions

### Solution 1: Enable Cloud Billing API (CURRENT TASK)

**Option A: Using Google Cloud Console** (Recommended)

1. **Visit the API page**:
   https://console.developers.google.com/apis/api/cloudbilling.googleapis.com/overview?project=893327148641

2. **Enable the API**:
   - Click the blue "ENABLE" button
   - Wait for the API to be enabled (usually takes a few seconds)

**Option B: Using gcloud CLI**

```bash
gcloud services enable cloudbilling.googleapis.com --project=engr49x-kspt
```

### Solution 2: Service Account Key Update (COMPLETED ✅)

The Extensions API 403 error was resolved by updating the service account key:

1. Generated new JSON key for `firebase-adminsdk-fbsvc@engr49x-kspt.iam.gserviceaccount.com`
2. Updated `GOOGLE_APPLICATION_CREDENTIALS` secret in GitHub Actions
3. Service account already had Firebase Admin role with all necessary permissions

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
