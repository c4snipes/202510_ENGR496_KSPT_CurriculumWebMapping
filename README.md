# KSPT — Codebase Structure & Application Architecture

This document complements `development-README.md` by describing the “final” repository layout and how the frontend, backend, and data/AI pipelines fit together.

## Repository structure (high level)

```
.
├── functions/                  # Firebase Cloud Functions (Express API + callable + triggers)
│   ├── index.js                # Main Express app + routes + AI pipeline wiring
│   ├── auth.js                 # Auth/user-management routes (mounted into the main app)
│   └── middleware/             # Auth/RBAC, validation, rate limiting, audit logging
├── webpage/                    # SvelteKit 5 app (adapter-static SPA build)
│   ├── src/
│   │   ├── routes/             # Pages (SvelteKit file-based routing)
│   │   └── lib/                # Components, stores, services, API client, utilities
│   └── e2e/                    # Playwright tests
├── scripts/                    # Local dev + CI glue (ports, emulators, seeding, e2e server)
├── docs/                       # Additional project documentation
├── AI/AI analysis/ai_alignment # Cloud Run job code + local runner for Gemini-based alignment
├── jsonCreators/               # One-off helpers to generate JSON from source files (offline tooling)
├── firebase.json               # Hosting/functions/emulators config (prod defaults)
├── firestore.rules             # Firestore security rules
└── storage.rules               # Cloud Storage security rules
```

## Runtime architecture (what runs where)

```mermaid
flowchart TB
  browser[Browser] --> hosting[Firebase Hosting\nstatic SPA: webpage/build]
  browser -->|HTTP| api[Cloud Functions\nExpress API: /api]
  browser -->|Firebase SDK| auth[Firebase Auth\nGoogle OAuth]

  api --> firestore[Cloud Firestore]
  api --> gcs[Cloud Storage]

  api -->|trigger| runjob[Cloud Run Job\nkspt-ai-alignment]
  runjob -->|write JSON output| gcs
  gcs -->|onFinalize| trigger[Cloud Function\nreconcileAiAlignmentOutput]
  trigger --> firestore
```

### Frontend (SvelteKit static SPA)

- The frontend is a SvelteKit 5 app built with `@sveltejs/adapter-static` (see `webpage/svelte.config.js`).
- Builds output to `webpage/build`, which is what Firebase Hosting serves (see `firebase.json`).
- Hosting rewrites all paths to `index.html`, so routing is client-side.

**Key frontend modules**

- API client: `webpage/src/lib/api.ts` (centralized `fetchFromAPI()` wrapper)
  - Chooses API base via `PUBLIC_API_BASE` (override) or defaults to prod vs emulator URLs.
  - Attaches Firebase ID tokens when signed in via `webpage/src/lib/stores/auth`.
- Pages: `webpage/src/routes/` (notably `/admin` for administration features).
- UI: `webpage/src/lib/components/` and `webpage/src/lib/components/ui/` (Tailwind + component libs).

### Backend (Firebase Cloud Functions)

The backend is an Express app deployed as a single HTTPS function:

- Entry: `functions/index.js`
- Exported HTTP function: `api` (deployed URL typically ends with `/api`)

**Core cross-cutting concerns**

- Auth/RBAC middleware: `functions/middleware/auth.js`
  - Verifies Firebase ID tokens and enforces `role` via custom claims (`admin` / `viewer`).
  - If a token is missing `role`, the middleware falls back to Firestore `Users` and backfills custom claims.
  - Supports a local emulator-only admin bypass when enabled (`KSPT_LOCAL_ADMIN_BYPASS=1` + headers).
- Validation: `functions/middleware/validation.js` (Joi schemas + request validator)
- Rate limiting: `functions/middleware/rateLimiter.js` (API-wide + stricter admin paths)
- Audit logging: `functions/middleware/auditLog.js` (writes to `audit_log`)

**Other deployed backend entrypoints**

- Callable function: `runAiMapping` (admin-only; consumes Gemini and returns a best-match standard)
- Storage trigger: `reconcileAiAlignmentOutput`
  - Watches for AI output JSON files in Cloud Storage and reconciles them back into Firestore (admin uploads).

## Data architecture (Firestore & Storage)

### Primary Firestore collections (as used by the current code)

- `Courses_Objectives` — course records and their learning objectives
- `Capte_Standards` — CAPTE standards (legacy collection name retained for compatibility)
- `Capte_Standards_Sets` — standards “sets”/versions (e.g., a legacy 2024 set)
- `Client_Mappings` — user-managed mappings/overrides
- `AI_Mappings` — AI-proposed mappings (staging)
- `Finalized_Mappings` — approved mappings
- `Admin_Uploads` — admin-uploaded syllabi + analysis status/metadata
- `Users` — email/uid/role/status backing store (also used to backfill custom claims)
- `audit_log` — append-only audit entries for administrative/mutating actions

### Cloud Storage layout (conceptual)

- Admin uploads: `admin_uploads/...` (configurable via env like `AI_ALIGNMENT_INPUT_PREFIX`)
- AI outputs: `ai_alignment/outputs/.../*.json` (configurable via `AI_ALIGNMENT_OUTPUT_PREFIX`)

## AI alignment pipeline (uploads → Cloud Run → reconciliation)

1. Admin uploads a syllabus (`.pdf`, `.doc`, `.docx`) from the `/admin` UI.
2. Backend stores the file (Cloud Storage by default; filesystem when `KSPT_LOCAL_UPLOAD_MODE=1`) and writes an `Admin_Uploads` Firestore document.
3. Backend triggers the Cloud Run Job (default name `kspt-ai-alignment`, region `us-central1`) to run the Gemini alignment process.
4. The job writes JSON output to the configured output prefix in Cloud Storage.
5. `reconcileAiAlignmentOutput` (Storage `onFinalize`) detects the new output file and updates the corresponding `Admin_Uploads` document with success/failure details.

For the job source and container build configuration, see `AI/AI analysis/ai_alignment/README.md`.

## Local development & testing architecture

### Dynamic emulator ports

Local dev uses dynamic emulator port assignment to avoid conflicts:

- Port resolution: `scripts/ports.mjs` writes `scripts/.ports.json` and generates `firebase-dev.json`.
- Dev runs: `npm run dev` (delegates to `webpage/`), which starts emulators + seeds + Vite.

### E2E tests

- Playwright config: `webpage/playwright.config.ts`
- Orchestration: `scripts/run-with-emulators.mjs` + `scripts/start-e2e-server.mjs`
  - Serves the built SPA and injects `PUBLIC_API_BASE` so tests hit the Functions emulator port.

## Where to look next

- General setup and commands: `README.md`
- Frontend deep dive: `docs/webpage/FRONTEND.md`
- API docs and OpenAPI spec: `docs/api/README.md` and `docs/api/openapi.yaml`
- System diagram (alternate/older): `docs/api/ARCHITECTURE.md`

