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

## Common Commands

### Frontend Development (webpage/)
```bash
cd webpage
npm install          # Install dependencies
npm run dev          # Start dev server (Vite)
npm run build        # Production build
npm run check        # Run svelte-check (TypeScript validation)
npm run lint         # Check formatting with Prettier
npm run format       # Auto-format with Prettier
```

### Firebase Deployment
```bash
firebase deploy --only hosting,functions    # Deploy both
firebase deploy --only hosting              # Deploy frontend only
firebase deploy --only functions            # Deploy API only
```

### Functions Development (functions/)
```bash
cd functions
npm install          # Install dependencies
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
