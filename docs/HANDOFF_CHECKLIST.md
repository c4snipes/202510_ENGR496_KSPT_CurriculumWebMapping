# Handoff Checklist

Use this checklist when preparing the Google Drive handoff folder for the school/professor.

## 1. Core Project Documentation

- [ ] Add [README.md](/Users/martin/Desktop/Untitled/README.md)
- [ ] Add [Application_Maintenance_Guidance.md](/Users/martin/Desktop/Untitled/docs/Application_Maintenance_Guidance.md)
- [ ] Add [README-project.md](/Users/martin/Desktop/Untitled/docs/README-project.md)
- [ ] Add [ARCHITECTURE.md](/Users/martin/Desktop/Untitled/docs/api/ARCHITECTURE.md)
- [ ] Add [USER_GUIDE.md](/Users/martin/Desktop/Untitled/docs/api/USER_GUIDE.md)

## 2. Production / Access Reference

- [ ] Add a short text file with:
  - Production app URL: `https://engr49x-kspt.web.app`
  - GitHub repo URL
  - Firebase project ID: `engr49x-kspt`
  - Main branch name: `main`
- [ ] Note who currently owns:
  - Firebase project access
  - GitHub repo admin access
  - Google Cloud / Vertex AI billing access

## 3. Deployment Materials

- [ ] Add [deploy.yml](/Users/martin/Desktop/Untitled/.github/workflows/deploy.yml)
- [ ] Add a short note that production deploys are triggered from `main`
- [ ] Add a short note describing the local manual fallback:

```bash
npm ci --prefix webpage
npm run build --prefix webpage
npm ci --prefix functions
firebase deploy --only hosting,functions
```

## 4. Database Backup / Restore Materials

- [ ] Add [export_firestore.py](/Users/martin/Desktop/Untitled/export_firestore.py)
- [ ] Add [import_firestore.py](/Users/martin/Desktop/Untitled/import_firestore.py)
- [ ] Add [download_db.yml](/Users/martin/Desktop/Untitled/.github/workflows/download_db.yml)
- [ ] Add [main.yml](/Users/martin/Desktop/Untitled/.github/workflows/main.yml) and label it as legacy/manual export
- [ ] Add the latest `firestore_export.json` backup file
- [ ] Add a short note saying:
  - restore should be tested in the emulator first
  - production restore is dry-run first, then `--apply`
  - the restore script performs upserts, not destructive replace-all restore

## 5. AI / Analysis Workflow Materials

- [ ] Add [AI alignment README](/Users/martin/Desktop/Untitled/AI/AI%20analysis/ai_alignment/README.md)
- [ ] Add a short note confirming the app now uses Vertex AI / service-account-backed auth in production
- [ ] Add who owns the service account and Vertex AI project permissions
- [ ] Add any school-owned service account setup instructions

## 6. Data Import Reference Files

- [ ] Add the current CAPTE standards example CSV
- [ ] Add the current CAPTE standards example PDF
- [ ] Add a sample course-objectives CSV template
- [ ] Add a short note describing accepted formats for:
  - CAPTE standards CSV/PDF
  - course objectives CSV
  - syllabus upload files

## 7. Admin Workflow Reference

- [ ] Add screenshots or a short PDF walkthrough for:
  - `Courses`
  - `Course Directory`
  - `CAPTE Standards`
  - `Uploads & Imports`
  - `AI Mapping Review`
- [ ] Add a short explanation of:
  - Viewer Mode vs Editor Mode
  - approving syllabus mappings into registered courses
  - rerunning objective analysis by visible / selected / all / individual course

## 8. Secrets / Credentials Handling

- [ ] Do **not** place personal API keys in the shared handoff folder
- [ ] Do **not** place temporary personal billing details in the shared handoff folder
- [ ] Only include school-owned credentials if the folder is access-restricted
- [ ] Prefer a separate restricted folder or separate password-managed handoff for:
  - service account JSON files
  - GitHub secrets inventory
  - Firebase admin ownership details
  - billing account ownership details

## 9. Recommended Folder Structure

- [ ] `01_Project_Overview`
- [ ] `02_Deployment`
- [ ] `03_Backups_and_Restore`
- [ ] `04_AI_and_Vertex_Setup`
- [ ] `05_Data_Formats_and_Examples`
- [ ] `06_Admin_Workflows`
- [ ] `07_Restricted_Access_Only`

## 10. Final Pre-Handoff Check

- [ ] Confirm production app loads
- [ ] Confirm admin login works
- [ ] Confirm latest backup file exists
- [ ] Confirm maintainer names and owners are written down
- [ ] Confirm any personal credentials used during development have been rotated or removed
- [ ] Confirm the handoff folder does not contain personal secrets
