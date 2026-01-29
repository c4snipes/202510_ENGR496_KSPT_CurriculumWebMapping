# KSPT Development Setup

Complete guide for setting up the KSPT development environment.

## Quick Start

```bash
npm run setup
```

This auto-detects your OS and architecture, then:

- Checks Node.js installation
- Installs system dependencies (optional - poppler, tesseract)
- Creates missing configuration files
- Installs frontend dependencies
- Installs Firebase Functions dependencies
- Checks Firebase CLI installation

## Prerequisites

| Requirement | macOS | Windows |
|-------------|-------|---------|
| **Node.js 22+** | [Download](https://nodejs.org/) | [Download](https://nodejs.org/) |
| **Python 3.x** | Pre-installed | [Download](https://python.org) |
| **Git** | `brew install git` | [Download](https://git-scm.com/) |

### Optional (for PDF processing)

| Dependency | macOS | Windows |
|------------|-------|---------|
| **Poppler** | `brew install poppler` | `winget install oschwartz10612.poppler` |
| **Tesseract** | `brew install tesseract` | `winget install UB-Mannheim.TesseractOCR` |

## Platform-Specific Setup

### macOS

```bash
npm run setup
# or directly:
./setup.sh
```

### Windows (PowerShell)

```powershell
.\setup.ps1
```

## Manual Setup

### 1. Install Dependencies

```bash
# Frontend
cd webpage && npm install

# Functions
cd functions && npm install
```

### 2. Firebase Authentication

```bash
firebase login
firebase use engr49x-kspt
```

### 3. Python Dependencies (optional)

```bash
pip install -r requirements.txt
```

## Development Commands

All commands run from the **project root**:

| Command | Description |
|---------|-------------|
| `npm run setup` | Run cross-platform setup |
| `npm run dev` | Start frontend at <http://localhost:5173> |
| `npm run build` | Build frontend for production |
| `npm run preview` | Preview production build |
| `npm run check` | TypeScript type checking |
| `npm run lint` | Check code formatting |
| `npm run format` | Auto-format code |
| `npm run functions:serve` | Start Firebase functions emulator |
| `npm run deploy` | Deploy everything to Firebase |
| `npm run deploy:hosting` | Deploy frontend only |
| `npm run deploy:functions` | Deploy functions only |

## Project Structure

```text
├── webpage/         # SvelteKit frontend
├── functions/       # Firebase Cloud Functions (API)
├── archive/         # Legacy Python scripts
├── setup.py         # Cross-platform setup entry point
├── setup.sh         # macOS setup script
├── setup.ps1        # Windows PowerShell setup script
├── docs/              # All project documentation
└── README.md          # Project overview
```

## URLs

- **Live Site**: <https://engr49x-kspt.web.app/>
- **Local Dev**: <http://localhost:5173>

## Troubleshooting

### Node version warning

```text
npm warn EBADENGINE Unsupported engine { required: { node: '22' }, current: { node: 'v25.x.x' } }
```

This is safe to ignore - newer Node versions work fine locally. Firebase runs Node 22 in production.

### Firebase not authenticated

```bash
firebase login
```

### Missing system dependencies

Run setup interactively to install optional dependencies:

```bash
./setup.sh
# Answer 'y' when prompted for system dependencies
```
