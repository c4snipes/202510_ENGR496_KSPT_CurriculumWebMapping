# Archive Directory

This directory contains legacy files and historical data from earlier stages of the KSPT project development. These files are preserved for reference but are not actively used in the current Node.js/Firebase implementation.

## Contents

### data/
Original source data files used during initial development:
- `2024-capte-pt-standards-required-elements.pdf` - CAPTE accreditation standards PDF
- `Redistribute4CSVfile2025CAPTE.csv` - CAPTE standards CSV export

### downloads/
Course syllabus PDFs used for testing and development:
- Clinical Seminar syllabi
- Clinical Medicine syllabi

### db-schema/
Database design artifacts from early development:
- `SQL_Schema_KSPT.drawio` - SQL database schema diagram (replaced by Firestore NoSQL design)

### json-data/
JSON data exports and backups

### legacy-archive/
Contents of the original `archive.zip` file from earlier project stages

## Files at Root

- `CAPTE_Objectives.db` - SQLite database from early development (replaced by Firebase Firestore)

## Historical Context

This project evolved from:
1. **Initial Phase (Python + SQLite)** - Early prototype using Python scripts, PDF parsing, and SQLite database
2. **Transition Phase** - Migration to Firebase and Node.js
3. **Current Phase (Node.js + Firebase)** - SvelteKit frontend, Firebase Functions backend, Firestore database

The files in this archive represent the Python/SQLite phase and are retained for:
- Historical reference
- Data provenance documentation
- Potential data recovery if needed
- Understanding the evolution of the project requirements

## Current Implementation

For the active codebase, see:
- `webpage/` - SvelteKit frontend application
- `functions/` - Firebase Cloud Functions backend
- `SETUP.md` - Current setup instructions
- `CLAUDE.md` - Project architecture documentation
