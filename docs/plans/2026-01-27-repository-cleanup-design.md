# Repository Cleanup and Reorganization Design

**Date:** 2026-01-27
**Status:** Approved
**Type:** Repository Maintenance

## Overview

Comprehensive cleanup and reorganization of the KSPT repository to remove legacy Python dependencies, organize archived files, update setup scripts for Node.js-only workflow, and modernize dependency management.

## Goals

1. Remove obsolete Python setup scripts and dependencies
2. Organize legacy files into `archive/` directory
3. Create modern, comprehensive setup scripts for new developers
4. Update and audit all package.json dependencies
5. Clean up cruft (logs, cache files, build artifacts)
6. Maintain clean root directory with clear purpose

## Design Decisions

### Cleanup Approach: Hybrid (Option C)
- **Delete completely:** Obvious cruft (venv, logs, cache, node_modules duplicates)
- **Archive:** Potentially useful historical data (PDFs, CSV, schema diagrams, SQLite DB)
- **Preserve:** Active scripts (export_firestore.py) and documentation

### Dependency Management: Root Coordination (Option C)
- Keep minimal root `package.json` for convenience scripts
- Maintain separate dependencies in `webpage/` and `functions/`
- Keep `firebase-admin` in root for administrative scripts
- No npm workspaces (unnecessary complexity for this project)

### Setup Scripts: Comprehensive Onboarding (Option B)
- Check for Node.js, npm, Firebase CLI
- Validate Git configuration
- Create `.env` files from templates
- Run installations and initial build
- Guide through Firebase authentication and project setup

### Directory Structure: Organized Separation (Option B)
```
.
├── .github/           # CI/CD workflows
├── archive/           # Historical files and legacy data
├── docs/              # Documentation
├── functions/         # Backend Firebase Functions
├── webpage/           # Frontend SvelteKit app
├── export_firestore.py # Active utility
├── firebase.json      # Firebase configuration
├── firestore.indexes.json
├── firestore.rules
├── lighthouserc.json
├── package.json       # Root coordination
├── setup.js           # Node.js setup orchestrator
├── setup.sh           # Unix/macOS setup
├── setup.ps1          # Windows PowerShell setup
├── CLAUDE.md
├── FEATURES.md
├── README.md
└── SETUP.md
```

## Files to Delete

### Cruft (immediate deletion with approval)
- `venv/` - Old Python virtual environment
- `__pycache__/` - Python bytecode cache
- `default.profraw` - Code coverage artifact
- `firebase-debug.log` (root)
- `webpage/firebase-debug.log`
- `node_modules/` at root (misplaced dependencies)
- `tore requirements.txt` (typo/backup file)
- `.DS_Store` files throughout repository
- `functions/index.js.backup` - Old backup
- `functions/package-locked.json` (typo)
- `public/` directory (superseded by webpage/build/)

### Old Setup Scripts (delete with approval)
- `setup.py` - Python-based setup orchestrator
- `setup.sh` - Bash setup for Python dependencies
- `setup.ps1` - PowerShell setup for Python dependencies
- `requirements.txt` - Python dependencies list

### Keep (DO NOT delete)
- `export_firestore.py` - Active Firestore utility script

## Files to Archive

Move to `archive/` directory:
- `data/` - Original PDFs and CSV files
- `downloads/` - Course syllabus PDFs
- `DB_Schema/` - SQL schema diagram
- `CAPTE_Objectives.db` - SQLite database
- `archive.zip` - Extract and organize contents
- `json data/` - JSON data files

### Archive Directory Structure
```
archive/
├── data/
│   ├── 2024-capte-pt-standards-required-elements.pdf
│   └── Redistribute4CSVfile2025CAPTE.csv
├── downloads/
│   └── [syllabus PDFs]
├── db-schema/
│   └── SQL_Schema_KSPT.drawio
├── legacy-archive/
│   └── [contents of archive.zip]
├── json-data/
│   └── [contents of "json data" folder]
├── CAPTE_Objectives.db
└── README.md
```

## New Setup Scripts

### 1. setup.js (Node.js orchestrator)
Cross-platform setup script that:
- Detects operating system
- Runs appropriate platform script (.sh or .ps1)
- Provides fallback instructions for unsupported platforms
- Can be run via `node setup.js` or `npm run setup`

### 2. setup.sh (Unix/macOS/Linux)
Comprehensive bash script:
- Checks for Node.js (v18+) and npm
- Checks for Firebase CLI, installs globally if missing
- Runs `npm install` in root, webpage/, functions/
- Creates `.env` from `.env.example` in webpage/
- Validates Git configuration (user.name, user.email)
- Prompts for Firebase login via `firebase login`
- Prompts to select/initialize Firebase project
- Runs `npm run build` in webpage/ to verify setup
- Prints success message with next steps

### 3. setup.ps1 (Windows PowerShell)
Windows equivalent of setup.sh:
- Same functionality as bash version
- Uses PowerShell-specific commands
- Checks winget/chocolatey for Node.js installation
- Handles Windows path conventions

### 4. .env.example (webpage/)
Template environment file:
```env
# Firebase Configuration
VITE_FIREBASE_API_KEY=your_api_key_here
VITE_FIREBASE_AUTH_DOMAIN=your_project.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=your_project_id
VITE_FIREBASE_STORAGE_BUCKET=your_project.appspot.com
VITE_FIREBASE_MESSAGING_SENDER_ID=your_sender_id
VITE_FIREBASE_APP_ID=your_app_id

# API Configuration
VITE_API_BASE_URL=https://us-central1-your-project.cloudfunctions.net/api
```

## Dependency Updates

### Root package.json
```json
{
  "name": "kspt",
  "version": "1.0.0",
  "private": true,
  "description": "KSPT - CAPTE accreditation standards tracking system",
  "scripts": {
    "setup": "node setup.js",
    "dev": "npm run dev --prefix webpage",
    "build": "npm run build --prefix webpage",
    "preview": "npm run preview --prefix webpage",
    "check": "npm run check --prefix webpage",
    "lint": "npm run lint --prefix webpage",
    "format": "npm run format --prefix webpage",
    "functions:serve": "firebase emulators:start --only functions",
    "deploy": "firebase deploy",
    "deploy:hosting": "firebase deploy --only hosting",
    "deploy:functions": "firebase deploy --only functions",
    "clean": "rm -rf node_modules webpage/node_modules functions/node_modules webpage/build webpage/.svelte-kit",
    "fresh-install": "npm run clean && npm install && cd webpage && npm install && cd ../functions && npm install"
  },
  "dependencies": {
    "firebase-admin": "^13.5.0"
  },
  "engines": {
    "node": ">=18.0.0",
    "npm": ">=9.0.0"
  }
}
```

**Changes:**
- Removed `csv-parser` and `pdf-parse` from root (move to functions/ if needed)
- Removed `@sveltejs/adapter-static` devDependency (belongs in webpage/)
- Added `version`, `private`, `description`, `engines`
- Added `clean` and `fresh-install` convenience scripts
- Updated `functions:serve` to use Firebase emulators
- Changed setup script to `node setup.js`

### webpage/package.json
- Audit all dependencies for latest versions
- Verify Svelte 5 + SvelteKit 2 + Tailwind v4 configuration
- Remove any unused dependencies
- Ensure all UI component dependencies are current

### functions/package.json
- Verify `firebase-admin` is NOT duplicated here (use root version)
- Check if `csv-parser` and `pdf-parse` are actually used
- Update all dependencies to latest compatible versions
- Ensure Node.js 22 is specified in `engines` field

## Path Updates Required

### .gitignore
- Remove obsolete entries (`venv/`, `__pycache__/`, old Python patterns)
- Decide whether to track `archive/` or exclude it
- Keep modern ignores (node_modules, .env, build artifacts, .DS_Store)

### firebase.json
- Verify `hosting.public` points to `webpage/build` ✓
- Verify `functions.source` points to `functions` ✓
- Should already be correct, just verify

### GitHub Actions workflows
- Verify all workflows reference correct paths
- Update any references to old setup scripts
- Already appear correct based on recent commits

### Documentation Files
- **README.md** - Update setup instructions to reference new scripts
- **SETUP.md** - Complete rewrite with new onboarding process
- **FEATURES.md** - Verify any file paths mentioned
- **CLAUDE.md** - Update architecture/structure section

### export_firestore.py
- Verify it doesn't reference archived files
- Update imports/paths if it references anything now in archive/

## Execution Plan

### Phase 1: Preparation (no deletions)
1. Create `archive/` directory structure
2. Create `.env.example` in webpage/
3. Write new setup scripts (setup.js, setup.sh, setup.ps1)
4. Update documentation (README.md, SETUP.md)
5. **Commit:** "feat: add new setup scripts and archive structure"

### Phase 2: Move to Archive
6. Move data/ to archive/data/
7. Move downloads/ to archive/downloads/
8. Move DB_Schema/ to archive/db-schema/
9. Move CAPTE_Objectives.db to archive/
10. Extract archive.zip to archive/legacy-archive/
11. Move "json data/" to archive/json-data/
12. Create archive/README.md documenting contents
13. **Commit:** "refactor: organize legacy files into archive"

### Phase 3: Delete Obsolete Files (get approval for each)
14. Delete venv/, __pycache__/, default.profraw
15. Delete firebase-debug.log files
16. Delete root node_modules/
17. Delete tore requirements.txt
18. Find and delete all .DS_Store files
19. Delete functions/index.js.backup, functions/package-locked.json
20. Delete public/ directory
21. Delete old setup files (setup.py, setup.sh, setup.ps1, requirements.txt)
22. **Commit:** "chore: remove obsolete files and build artifacts"

### Phase 4: Dependency Updates
23. Update root package.json
24. Audit webpage/package.json dependencies
25. Audit functions/package.json dependencies
26. Run `npm install` in root
27. Run `npm install` in webpage/
28. Run `npm install` in functions/
29. **Commit:** "chore: update dependencies and package configuration"

### Phase 5: Path Updates and Verification
30. Update .gitignore
31. Verify firebase.json paths
32. Check export_firestore.py for path issues
33. Update CLAUDE.md architecture section
34. **Commit:** "docs: update paths and documentation"

### Phase 6: Testing
35. Run `npm run setup` to test new setup script
36. Run `npm run dev` - verify dev server starts
37. Run `npm run build` - verify production build succeeds
38. Run `npm run check` - verify TypeScript validation
39. Run `npm run lint` - verify formatting checks
40. Run `firebase emulators:start` - verify functions work
41. Check GitHub Actions workflows still pass

### Rollback Plan
- Create backup branch before starting: `git checkout -b backup-before-cleanup`
- Each phase has its own commit for easy rollback
- Can cherry-pick individual commits if needed

## Testing Checklist

- [ ] New setup script runs successfully on macOS/Linux
- [ ] New setup script runs successfully on Windows
- [ ] Development server starts without errors
- [ ] Production build completes successfully
- [ ] TypeScript validation passes
- [ ] Linting/formatting checks pass
- [ ] Firebase emulators start correctly
- [ ] GitHub Actions workflows pass
- [ ] All documentation links work
- [ ] No broken import paths in code

## Success Criteria

1. **Clean repository structure** - Root directory contains only essential files
2. **Working setup** - New developers can run one script to get started
3. **No broken references** - All file paths and imports work correctly
4. **Updated dependencies** - All packages are current and properly organized
5. **Preserved history** - Important legacy files archived for reference
6. **Passing tests** - All CI/CD workflows continue to work

## Notes

- Manual approval required for each deletion phase
- Keep export_firestore.py as active utility
- firebase-admin stays in root package.json for admin scripts
- Archive directory may be gitignored or tracked (TBD)
