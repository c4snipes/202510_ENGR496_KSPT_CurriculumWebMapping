# Application Maintenance Guidance

This guide documents the production deployment flow and the Firestore backup/restore procedures for the KSPT application.

## Scope

This application uses:

- Firebase Hosting for the frontend
- Firebase Functions for the API
- Cloud Firestore for application data

Production site:

- [https://engr49x-kspt.web.app](https://engr49x-kspt.web.app)

Primary repository branch:

- `main`

## Deployment Flow

### Standard deployment path

The normal production deployment flow is GitHub-driven.

Workflow:

- [deploy.yml](/Users/martin/Desktop/Untitled/.github/workflows/deploy.yml)

Trigger conditions:

- manual `workflow_dispatch`
- push to `main` that changes:
  - `webpage/**`
  - `functions/**`
  - `public/**`
  - `firebase.json`

What the workflow does:

1. Checks out the repository
2. Installs `webpage` dependencies
3. Builds the production frontend
4. Installs `functions` dependencies
5. Deploys Firebase Hosting and Firebase Functions

### GitHub secrets required for deploy

The workflow currently expects these GitHub secrets:

- `PUBLIC_FIREBASE_API_KEY`
- `PUBLIC_FIREBASE_AUTH_DOMAIN`
- `PUBLIC_FIREBASE_PROJECT_ID`
- `GOOGLE_APPLICATION_CREDENTIALS`

Notes:

- `GOOGLE_APPLICATION_CREDENTIALS` is used by the Firebase deploy action for production deploy access.
- If any of these secrets are missing or rotated, the deploy workflow may fail.

### Local manual deploy fallback

If GitHub Actions is unavailable, the app can still be deployed manually.

From the repo root:

```bash
npm ci --prefix webpage
npm run build --prefix webpage
npm ci --prefix functions
firebase deploy --only hosting,functions
```

Requirements for local manual deploy:

- Firebase CLI installed
- authenticated Firebase/GCP session with permission to deploy
- access to the correct Firebase project

### Post-deploy verification

After any deploy:

1. Open the production site
2. Verify the main public overview loads
3. Verify admin sign-in works
4. Verify these admin sections load:
   - `Courses`
   - `Course Directory`
   - `CAPTE Standards`
   - `Uploads & Imports`
   - `AI Mapping Review`
5. Verify at least one authenticated API-backed screen loads real data

### Rollback guidance

There is no automated rollback workflow in this repository today.

Current rollback method:

1. Identify the last known good commit on `main`
2. Re-deploy that commit through GitHub Actions or local `firebase deploy`

This is operationally simple, but it is not one-click rollback automation.

## Database Backup Procedure

### What exists today

The repository already includes a Firestore JSON export script:

- [export_firestore.py](/Users/martin/Desktop/Untitled/export_firestore.py)

There are also manual GitHub Actions workflows that run it:

- [download_db.yml](/Users/martin/Desktop/Untitled/.github/workflows/download_db.yml)
- [main.yml](/Users/martin/Desktop/Untitled/.github/workflows/main.yml)

These workflows produce:

- `firestore_export.json`

as a downloadable GitHub Actions artifact.

### Backup method A: GitHub Actions manual export

Recommended for routine backups.

Steps:

1. Go to GitHub Actions
2. Run either:
   - `Export Firestore to JSON` (`download_db.yml`)
   - or the legacy equivalent (`main.yml`)
3. Wait for the job to finish
4. Download the artifact:
   - `firestore-json-export`
5. Store it in a controlled backup location

Current workflow behavior:

- manual only
- not scheduled
- retention is currently 1 day in GitHub artifacts

### Backup method B: local export

Use this when a local backup is needed outside GitHub Actions.

Required environment variable:

- `FIREBASE_SERVICE_ACCOUNT`

Accepted formats:

- raw JSON service account contents
- or a filesystem path to a service account JSON file

Command:

```bash
python export_firestore.py
```

Output:

- `firestore_export.json`

### Backup format notes

The export script preserves structured Firestore values for:

- timestamps
- bytes
- geopoints
- document references

That makes the backup file compatible with the restore script in this repository.

## Database Restore Procedure

### What is implemented now

This repository now includes a Firestore restore utility:

- [import_firestore.py](/Users/martin/Desktop/Untitled/import_firestore.py)

This restores from the JSON backup produced by [export_firestore.py](/Users/martin/Desktop/Untitled/export_firestore.py).

### Important safety behavior

The restore script:

- defaults to **dry run**
- requires `--apply` to write
- performs **upserts**
- does **not** delete documents that are not present in the backup

That means it is safe by default, but it is not an exact destructive “replace everything” restore.

### Recommended restore order

Recommended process:

1. Restore into the Firestore emulator first
2. Verify the application behaves correctly
3. Only then restore into production if truly needed

### Restore to local emulator

Start emulators first, then set:

- `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080`
- `FIREBASE_SERVICE_ACCOUNT` with production read/write credentials or a path to the JSON file

Dry run:

```bash
python import_firestore.py --file firestore_export.json
```

Apply restore:

```bash
python import_firestore.py --file firestore_export.json --apply
```

### Restore to production Firestore

Only do this intentionally and after emulator verification.

Required:

- `FIREBASE_SERVICE_ACCOUNT`
- do **not** set `FIRESTORE_EMULATOR_HOST`

Dry run:

```bash
python import_firestore.py --file firestore_export.json
```

Apply restore:

```bash
python import_firestore.py --file firestore_export.json --apply
```

### Restore only selected collections

The restore script can target only specific collections.

Example:

```bash
python import_firestore.py --file firestore_export.json --collection Courses_Objectives --collection Client_Mappings --apply
```

### Limitations of the current restore approach

Current restore behavior is suitable for operational recovery and controlled correction, but has limits:

- it does not delete documents missing from the backup
- it is not a point-in-time managed Firestore export/import restore
- it is still an operator-run procedure, not scheduled disaster recovery

If the school later wants enterprise-grade restore, the next step would be:

- scheduled managed Firestore exports to Cloud Storage
- documented GCP-native import procedures
- retention policy outside GitHub artifact storage

## Developer/Testing Utilities

The following scripts are useful for safe local verification:

- [seed-emulator.mjs](/Users/martin/Desktop/Untitled/scripts/seed-emulator.mjs)
- [seed-firestore-emulator.mjs](/Users/martin/Desktop/Untitled/scripts/seed-firestore-emulator.mjs)

These are helpful for local testing, but they are **not** production restore tools.

## Minimum Maintenance Checklist

When handing this application to another maintainer, make sure they have:

- Firebase project deploy access
- GitHub Actions access
- the required GitHub secrets
- a valid service account for Firestore export and restore
- this guide

Routine maintenance checklist:

1. Confirm deploy workflow still passes on `main`
2. Run a manual Firestore export before risky data migrations
3. Save the exported JSON outside GitHub artifacts
4. Test restore into emulator before any production restore
5. Re-verify the admin area after restore or deploy
