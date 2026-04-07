# KSPT – CAPTE Curriculum Mapping Tool

Krannert School of Physical Therapy accreditation standards tracker. Frontend is SvelteKit 5 (static build) with some component libraries and backend is Firebase Cloud Functions + Firestore + Google OAuth. 

## Quick Start (macOS/Linux)
```bash
npm run setup
npm run dev
```
Open the app at http://localhost:5173. Emulator UI defaults to http://localhost:4000 (dynamic if ports are taken).

## Quick Start (Windows)
```powershell
npm run setup
npm run dev
```
If PowerShell blocks script execution, run `Set-ExecutionPolicy -Scope Process Bypass -Force` and retry.

## Quick Start (Codespaces)
```bash
npm run setup
npm run predev
npm run dev
```
Codespaces binds emulators to `0.0.0.0` for port forwarding. Use forwarded ports from the Ports panel.

## Architecture at a glance
- **Frontend**: `webpage/` (SvelteKit 5 + Tailwind + shadcn) built as static assets.
- **Backend**: `functions/` (Express on Firebase Functions) with middleware for auth, validation, rate limiting, audit logging.
- **Database**: Firestore (collections: `Courses_Objectives`, `Capte_Standards`, `Client_Mappings`, `AI_Mappings`, `Finalized_Mappings`, `audit_log`, `Users`).
- **Auth/Roles**: Firebase Auth with custom claim `role` (`admin` / `viewer`). Role fallback syncs from Firestore `Users` on first login.
- **Testing**: Vitest (frontend + functions) and Playwright E2E (Chromium + Firefox).
- **Dynamic ports**: All emulators ports are resolved at runtime (`scripts/ports.mjs find`) and written to `firebase-dev.json` + `scripts/.ports.json`.

## Prerequisites
- Node.js >= 20, npm >= 9
- Firebase CLI installed and authenticated (for dev seeding / emulators)
- Java 17+ (Firestore emulator)

## Key scripts (root)
- `npm run setup` — install deps + basic checks.
- `npm run dev` — start Svelte dev + emulators (dynamic ports) from `webpage/`.
- `npm run test` — functions + frontend unit tests.
- `npm run test:e2e` — Playwright E2E (auto-starts emulators via dynamic ports).
- `npm run test:e2e:ui` — Playwright UI mode (auto-starts emulators).
- `npm run test:all` — unit tests then E2E (auto-starts emulators).
- `npm run clean` / `npm run fresh-install` — remove artifacts, reinstall, install Playwright browsers.

## Key scripts (helpers)
- `scripts/ports.mjs find` — resolve free ports, write `firebase-dev.json` + `scripts/.ports.json`.
- `scripts/start-e2e-server.mjs` — waits for Firestore/Auth/Functions (or `--wait=svc1,svc2`) and serves `webpage/build` on port 4173 with dynamic `PUBLIC_API_BASE`; use `--wait-only` to just block until ready.
- `scripts/run-with-emulators.mjs` — start emulators and run a command (default Playwright E2E); supports `seed`, `seed:dev`, `seed:ci`, `seed:users` subcommands. Use `EMULATORS_RUNNING=1` with `--no-emu` to run against already-running emulators without starting new ones.
- `scripts/seed.mjs dev|ci|users` — unified seeding entrypoints (dev=prod clone to emulator; ci=fixture; users=Users-only). Requires emulators running.
- `scripts/ensure-webpage-deps.mjs` — checks/reinstalls `webpage` dependencies required for tests/builds.
- `scripts/doctor.js` — environment diagnostics.

## Running locally (dev)
```bash
npm run setup           # once
npm run dev             # starts emulators (dynamic ports) + seeds + Vite dev server
```
Ports chosen dynamically are stored in `scripts/.ports.json`. `firebase-dev.json` is regenerated to match.

## Testing
- **Unit**: `npm test` (functions + webpage)
- **E2E (managed emulators)**: `npm run test:e2e` (starts emulators, runs Playwright, shuts down)
  - Faster reuse of existing build: `PW_SKIP_BUILD=1 npm run test:e2e`
- **E2E UI (managed emulators)**: `npm run test:e2e:ui`
- **All tests**: `npm run test:all`

Playwright serves the built app via `start-e2e-server.mjs` (static server at 4173) and injects `PUBLIC_API_BASE` pointing to the dynamic Functions emulator port.
If emulators are already running, use `EMULATORS_RUNNING=1` with `--no-emu` when calling `run-with-emulators.mjs` directly.

## CI/CD (workflows overview)
- `build.yml` — Svelte check + production build on PRs.
- `health.yml` — build metrics, dependency audit, unit tests on PRs.
- `deploy.yml` — deploy to Firebase on push to `main`.
- `triage.yml` — PR/issue labeling & reviewers.
- `download_db.yml` — manual Firestore export.
- `main.yml` — manual Firestore export (legacy workflow).
- `show-firebase-config.yml` — print Firebase env exports for local dev (manual).

## Maintenance
- [Application Maintenance Guidance](./docs/Application_Maintenance_Guidance.md) — production deploy flow plus Firestore backup/restore procedures.

## Emulator defaults (resolved dynamically)
Base defaults: UI 4000, Auth 9099, Firestore 8080, Functions 5001, Hub 4400. If occupied, `ports.mjs find` increments until free, writes the chosen values to `.ports.json` and `firebase-dev.json`. In Codespaces/Gitpod, emulators bind to `0.0.0.0` for port forwarding.

## Devcontainer note
`.devcontainer/devcontainer.json` forwards common stable ports (5173 Vite, 4173 E2E static server, 4000 Emulator UI) and auto-forwards other dynamic ports silently.

## Codespace
- `ports.mjs find` binds emulators to `0.0.0.0` automatically for port forwarding.
- Run `npm run predev` (writes `firebase-dev.json` with dynamic ports) before `npm run dev` or `npm run test:e2e`.
- `npm run test:e2e` starts emulators inside the workspace; forwarded ports appear dynamically.
- If you prefer manual emulator start, run `firebase emulators:start --project engr49x-kspt --config firebase-dev.json --only firestore,functions,auth` in a separate terminal.

## Auth and roles
- Firebase Auth ID token carries `role` via custom claims.
- If missing, backend looks up Firestore `Users` (by email), backfills claims, and creates a `Users` doc for first-time sign-in.
- Admin-only routes use `verifyToken` + `requireRole('admin')` (with rate limiting where noted).

## Data/API surface (high level)
- Read (optional auth): `/courses`, `/objectives`, `/capte_standards_v2`, `/client_mappings`, `/course_objectives`
- Auth/admin: `GET /auth/me`; `GET/POST /admin/users` (list + pre-provision); `PUT /users/:uid/role`, `PUT /users/:uid/status`, `DELETE /users/:uid`
- Audit: `GET /admin/audit-logs`, `GET /admin/audit-logs/stats`
- Admin CRUD: `POST/PUT/DELETE /client_mappings`, `POST/PUT/DELETE /courses`, `POST/PUT/DELETE /objectives`, `POST/PUT/DELETE /capte_standards_v2`
- Imports: `POST /courses/import-csv`, `POST /capte/import-pdf`
- AI mappings: `GET/POST/PUT/DELETE /ai_mappings`, `POST /ai_mappings/:id/approve`
- AI uploads: `GET /admin/ai-mappings`, `POST /admin/uploads`, `DELETE /admin/uploads/:id`, `POST /admin/uploads/batch-delete`
- Cache: `POST /cache/clear`
- Callable: `runAiMapping` (admin only).

## Troubleshooting
- **Timeout waiting for emulators**: ensure you ran `npm run dev` or use `npm run test:e2e` (managed emulators).
- **Missing deps during tests/build**: run `npm run test` or `node scripts/ensure-webpage-deps.mjs` to reinstall `webpage` dependencies.
- **Stale build during E2E**: rerun without `PW_SKIP_BUILD`, or rebuild via `npm run build --prefix webpage`.
- **Ports conflict**: remove `scripts/.ports.json` and rerun `ports.mjs find` (or `npm run predev`).

## Directory guide
- `webpage/` — SvelteKit app, lib components, stores, utils, tests, e2e.
- `functions/` — Firebase Functions (Express API) + middleware + tests.
- `scripts/` — port resolution, seeders, env checks, dependency fixups, e2e server, emulator runner.
- `docs/` — project/API docs.
- `AI/` — analysis/report tooling (ai_alignment).
- `archive/` — legacy materials.
