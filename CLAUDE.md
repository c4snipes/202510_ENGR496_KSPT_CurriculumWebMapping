# CLAUDE.md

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
├── CLAUDE.md
├── FEATURES.md
├── README.md
└── SETUP.md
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
