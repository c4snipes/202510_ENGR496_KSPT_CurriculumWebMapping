# KSPT - Accreditation Tracking System

[![Build](https://github.com/RBASOE-Class-Projects/202510_ENGR496_KSPT/actions/workflows/build.yml/badge.svg)](https://github.com/RBASOE-Class-Projects/202510_ENGR496_KSPT/actions/workflows/build.yml)
[![Deploy](https://github.com/RBASOE-Class-Projects/202510_ENGR496_KSPT/actions/workflows/deploy.yml/badge.svg)](https://github.com/RBASOE-Class-Projects/202510_ENGR496_KSPT/actions/workflows/deploy.yml)

A web application for tracking CAPTE (Commission on Accreditation in Physical Therapy Education) accreditation standards and mapping them to course objectives. Built for ENGR496.

**Live Site**: https://engr49x-kspt.web.app/

## Quick Start

```bash
npm run setup    # Install all dependencies
npm run dev      # Start dev server at http://localhost:5173
```

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | SvelteKit 2, Svelte 5, Tailwind CSS v4 |
| Backend | Firebase Functions (Node.js 22), Express |
| Database | Cloud Firestore |
| Hosting | Firebase Hosting |
| CI/CD | GitHub Actions |

## Project Structure

```
.
├── webpage/           # SvelteKit frontend application
├── functions/         # Firebase Cloud Functions (REST API)
├── docs/              # All project documentation
├── archive/           # Legacy Python/SQLite files
├── .github/           # CI/CD workflows
├── firebase.json      # Firebase configuration
└── firestore.rules    # Database security rules
```

## Documentation

| Document | Description |
|----------|-------------|
| [Setup Guide](docs/SETUP.md) | Development environment setup |
| [Architecture](docs/CLAUDE.md) | System architecture, data flow, and backend details |
| [Features](docs/FEATURES.md) | Feature checklist and implementation status |
| [API Architecture](docs/api/ARCHITECTURE.md) | REST API design and endpoints |
| [API User Guide](docs/api/USER_GUIDE.md) | How to use the API |

## Common Commands

```bash
npm run dev              # Start frontend dev server
npm run build            # Production build
npm run deploy           # Deploy hosting + functions
npm run deploy:hosting   # Deploy frontend only
npm run deploy:functions # Deploy API only
npm run check            # TypeScript type checking
```

## Developers

Cole Snipes & Cherry | University of Indianapolis
=======
# KSPT Documentation

## Project Documentation

| Document | Description |
|----------|-------------|
| [CLAUDE.md](CLAUDE.md) | Architecture, data flow, backend/frontend details, and developer guide |
| [FEATURES.md](FEATURES.md) | Feature checklist and implementation roadmap |
| [SETUP.md](SETUP.md) | Development environment setup guide |
| [README-project.md](README-project.md) | Original project README (archived) |

## API Documentation

| Document | Description |
|----------|-------------|
| [API Architecture](api/ARCHITECTURE.md) | REST API design, endpoints, and middleware |
| [API User Guide](api/USER_GUIDE.md) | How to use the API as a client |
| [OpenAPI Spec](api/openapi.yaml) | Machine-readable API specification |

## Frontend Documentation

| Document | Description |
|----------|-------------|
| [Frontend Overview](webpage/README.md) | SvelteKit app architecture and component hierarchy |

## Plans & Decisions

| Document | Description |
|----------|-------------|
| [Admin Auth Integration](plans/2026-01-22-admin-auth-integration.md) | Auth system design plan |
| [Repository Cleanup](plans/2026-01-27-repository-cleanup-design.md) | Repo reorganization design |
| [Firebase Extensions Fix](firebase-extensions-api-fix.md) | Firebase API fix notes |
>>>>>>> refs/remotes/origin/main
