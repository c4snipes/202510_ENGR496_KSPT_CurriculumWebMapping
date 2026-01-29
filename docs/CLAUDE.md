# Architecture & Developer Guide

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

KSPT DS Project - A web application for tracking CAPTE (Commission on Accreditation in Physical Therapy Education) accreditation standards and mapping them to course objectives. Built for ENGR496.

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                    Firebase Hosting                          │
│                  (webpage/build output)                      │
├─────────────────────────────────────────────────────────────┤
│                 SvelteKit Static Site                        │
│   webpage/src/routes/     → Single page with tabs           │
│   webpage/src/lib/        → Components, API client, utils   │
├─────────────────────────────────────────────────────────────┤
│              Firebase Cloud Functions                        │
│   functions/index.js      → Express REST API                │
│   Endpoints: /courses, /objectives, /standards,             │
│              /course_objectives                              │
├─────────────────────────────────────────────────────────────┤
│                    Firestore Database                        │
│   Collections: courses, objectives, capte_standards,        │
│                course_objectives                             │
└─────────────────────────────────────────────────────────────┘
```

**Frontend**: SvelteKit 2 + Svelte 5 with Tailwind CSS v4, compiled to static site
**Backend**: Firebase Functions (Node.js 22) with Express, Firestore database
**Hosting**: Firebase Hosting (static files from `webpage/build`)

## Repository Structure

```
.
├── .github/           # CI/CD workflows
├── archive/           # Historical files and legacy data (Python phase)
├── docs/              # Documentation
├── functions/         # Backend Firebase Functions (Node.js 22)
├── webpage/           # Frontend SvelteKit app (Svelte 5 + Tailwind v4)
├── export_firestore.py # Firestore export utility
├── firebase.json      # Firebase configuration
├── firestore.indexes.json
├── firestore.rules
├── lighthouserc.json
├── package.json       # Root coordination scripts
├── setup.js           # Cross-platform setup orchestrator
├── setup.sh           # Unix/macOS setup script
├── setup.ps1          # Windows PowerShell setup script
├── docs/              # All project documentation
└── README.md          # Project overview
```

**Archive Directory**: Contains legacy files from the initial Python/SQLite development phase, preserved for historical reference. See `archive/README.md` for details.

## Common Commands

### Initial Setup
```bash
npm run setup        # Run cross-platform setup (Node.js, Firebase CLI, dependencies)
# OR manually:
node setup.js        # Cross-platform orchestrator
./setup.sh           # Unix/macOS
.\setup.ps1          # Windows PowerShell
```

### Frontend Development (webpage/)
```bash
npm run dev          # Start dev server from root
npm run build        # Production build
npm run check        # Run svelte-check (TypeScript validation)
npm run lint         # Check formatting with Prettier
npm run format       # Auto-format with Prettier

# Or from webpage/ directory:
cd webpage
npm install          # Install dependencies
npm run dev          # Start dev server (Vite)
```

### Firebase Deployment
```bash
npm run deploy                              # Deploy both hosting and functions
npm run deploy:hosting                      # Deploy frontend only
npm run deploy:functions                    # Deploy API only
firebase deploy --only hosting,functions    # Alternative syntax
```

### Functions Development
```bash
npm run functions:serve    # Start Firebase emulators from root
firebase emulators:start   # Alternative syntax

# From functions/ directory:
cd functions
npm install                # Install dependencies
```

### Utility Scripts
```bash
npm run clean              # Remove all node_modules and build artifacts
npm run fresh-install      # Clean + install all dependencies
python3 export_firestore.py  # Export Firestore data to JSON
```

## Key Files

- `webpage/src/lib/api.ts` - API client, defines `API_BASE` endpoint
- `webpage/src/lib/components/Overview.svelte` - Main data display component with tabs for accreditation standards and courses
- `functions/index.js` - All API endpoints (Express routes)
- `firebase.json` - Hosting and functions configuration

## Data Flow

1. Frontend calls `fetchFromAPI()` from `$lib/api.ts`
2. Requests go to Firebase Functions at `us-central1-engr49x-kspt.cloudfunctions.net/api`
3. Functions query Firestore collections and return JSON
4. `/courses` endpoint expands linked objectives via `objectives_expanded` field

## GitHub Actions

- **ci.yml**: PR checks - runs `svelte-check` and `build` on webpage changes
- **firebase-deploy.yml**: Auto-deploys to Firebase on push to main
- **lighthouse.yml**: Performance audit on PRs affecting webpage
- **label.yml**: Auto-labels PRs by file paths
- **pr-size.yml**: Adds size labels (XS/S/M/L/XL) to PRs
- **summary.yml**: AI-summarizes new issues

## Svelte 5 Notes

This project uses **Svelte 5** with runes. Key differences from Svelte 4:
- Use `$state()` for reactive variables instead of `let`
- Use `$derived()` for computed values instead of `$:`
- Use `$effect()` for side effects instead of `$:`
- Use `onclick` (lowercase) instead of `on:click`

## Authentication & Authorization

### Role System
Three roles with hierarchical permissions:
- **admin**: Full CRUD access, can manage users and view audit logs
- **editor**: Create/update courses and objectives (future role, not yet implemented)
- **viewer**: Read-only access (default for all authenticated users)

### Admin Allowlist
Hardcoded permanent admins in `functions/middleware/auth.js` and `webpage/src/lib/stores/auth.ts`:
```javascript
export const ADMIN_ALLOWLIST = ['portert@uindy.edu', 'snipesc@uindy.edu'];
```

Allowlisted admins:
- Always receive admin role regardless of custom claims
- Cannot be demoted through the UI
- Checked on both frontend and backend

### Role Impersonation
Admins can test viewer permissions by switching view modes in the UI. The `viewingAs` state (stored in localStorage) determines what permissions are enforced on the frontend, while backend always respects actual role.

### Authentication Flow
1. User signs in with Google OAuth (`signInWithPopup`)
2. Firebase Auth token includes custom claim `role` 
3. Backend middleware (`verifyToken`) extracts role from token, overrides with admin for allowlisted users
4. Frontend store (`authStore`) maintains `role` (actual) and `viewingAs` (current view mode)

### Protected Endpoints
All API endpoints require authentication via `verifyToken` middleware. Role checks use `requireRole(['admin'])` for admin-only endpoints.

## Backend Architecture

### Caching Strategy
The API implements TTL-based in-memory caching for objectives and standards:
- **Objective cache**: 10-minute TTL, used when expanding course objectives
- **Standard cache**: 10-minute TTL, used when fetching standards
- Cache invalidation: Automatic on write operations (POST/PUT/DELETE) for affected resources

Bulk fetching with caching:
```javascript
// Fetch multiple objectives efficiently (10 per Firestore query due to 'in' limit)
const objectiveMap = await getObjectivesBulkCached([id1, id2, ...]);
```

### Rate Limiting
Two-tier rate limiting via `rate-limiter-flexible`:
- **apiRateLimit**: Applied to all routes (100 requests per 15 minutes per IP)
- **strictRateLimit**: Previously applied to specific endpoints, now removed from objective CRUD to prevent admin blocks

### Audit Logging
All write operations (POST/PUT/DELETE) log changes to `audit_log` collection:
- Captures before/after state for updates
- Records user email, timestamp, operation type
- Admin-only read access via `/admin/audit-log` endpoint
- Middleware: `auditLog(req, res, next)` wraps handlers

### Bidirectional Relationships
Course-objective relationships are maintained bidirectionally:
- **On objective creation**: If `course_id` provided, adds objective ID to course's `objectives` array
- **On objective deletion**: Removes objective ID from parent course's `objectives` array
- Uses Firestore `arrayUnion` and `arrayRemove` for atomic updates

## Frontend Architecture

### Component Hierarchy
```
+page.svelte
├── Header.svelte (auth state, sign in/out)
├── FilterBar.svelte (semester/year filters)
├── Alerts.svelte (info banners)
└── Overview.svelte (main data display)
    ├── Standards.svelte (CAPTE standards tab)
    ├── Courses/Objectives tabs (inline)
    └── KeyMetrics.svelte (summary stats)

admin/+page.svelte
├── UserManagement.svelte (role assignments)
├── AuditLog.svelte (change history with CSV export)
└── DataEditor.svelte (CRUD for courses/objectives)
```

### State Management
- **Auth**: Svelte stores in `$lib/stores/auth.ts` with Firebase `onAuthStateChanged` listener
- **Component state**: Svelte 5 `$state()` runes for reactive variables
- **Cross-component communication**: Custom events (`on:semesterChange`, `on:yearChange`) and component refs (`bind:this`)

### API Client Pattern
Centralized in `$lib/api.ts`:
```typescript
import { fetchFromAPI } from '$lib/api';
const courses = await fetchFromAPI('/courses');
```

Automatically includes auth token from `authStore` when needed. All requests go through this wrapper.

## Firestore Schema

### Collections
- **courses**: Course definitions with `objectives` array (IDs), `course_code`, `course_name`
- **objectives**: Learning objectives with `objective_text`, `objective_number`, optional `course_id`, `course_code`
- **capte_standards_v2**: CAPTE accreditation standards with `standard_number`, `description`, `category`, `year`
- **audit_log**: Change tracking (admin-only read access)
- **rate_limits**: Server-side rate limit tracking

### Key Fields
- **courses.objectives**: Array of objective IDs (maintained automatically on objective create/delete)
- **objectives.course_id**: Optional parent course reference
- **All collections**: `created_at`, `updated_at`, `created_by`, `updated_by` for audit trail

## Security Rules
Defined in `firestore.rules` with role-based access:
- **Read**: All authenticated users can read courses, objectives, standards
- **Write**: Only admins can create/update/delete (editor role planned but not enforced yet)
- **Audit log**: Admin read-only, write via Functions only
- **Rate limits**: No client access (Functions only)

## Development Workflows

### Local Development with Emulators
```bash
# Terminal 1: Start Functions emulator
npm run functions:serve

# Terminal 2: Start frontend dev server
npm run dev
```

Update `webpage/src/lib/api.ts` to point to emulator:
```typescript
export const API_BASE = "http://localhost:5001/engr49x-kspt/us-central1/api";
```

### Deploying Changes
```bash
# Full deployment (hosting + functions)
npm run deploy

# Frontend only (faster for UI changes)
npm run deploy:hosting

# Backend only (for API changes)
npm run deploy:functions
```

### Adding New Endpoints
1. Add route in `functions/index.js`
2. Apply middleware: `verifyToken` for auth, `requireRole(['admin'])` for admin-only
3. Add `auditLog` middleware for write operations
4. Invalidate relevant caches after mutations
5. Update Firestore rules if new collection created

### Modifying Admin Allowlist
Update both locations (must match):
- `functions/middleware/auth.js` - Backend authorization
- `webpage/src/lib/stores/auth.ts` - Frontend role detection

## Troubleshooting

### "Too many authentication attempts" error
- Rate limiting may be blocking legitimate admin operations
- Check `functions/middleware/rateLimiter.js` - ensure `strictRateLimit` not applied to critical endpoints

### Objectives not showing in course expansion
- Verify bidirectional relationship: course has objective ID in `objectives` array
- Check objective cache - may need manual cache clear (redeploy functions)
- Confirm objective `course_id` field matches parent course ID

### Role not updating after custom claim change
- Frontend: Force token refresh via sign out/sign in
- Backend: Token refresh happens automatically on next request
- Custom claims propagate within ~1 hour (Firebase limitation)

### Git push failures with large files
- Binary files (images) can cause timeouts
- Increase buffer: `git config http.postBuffer 524288000`
- Enable compression: `git config core.compression 9`
- Consider Git LFS for files >1MB


<claude-mem-context>
# Recent Activity

<!-- This section is auto-generated by claude-mem. Edit content outside the tags. -->

*No recent activity*
</claude-mem-context>