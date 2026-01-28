# KSPT Development Environment Setup
# Windows PowerShell setup script

$ErrorActionPreference = "Stop"

# Change to script's directory
Set-Location $PSScriptRoot

function Write-Info { param($msg) Write-Host "i  $msg" -ForegroundColor Blue }
function Write-Success { param($msg) Write-Host "[OK]  $msg" -ForegroundColor Green }
function Write-Warn { param($msg) Write-Host "!  $msg" -ForegroundColor Yellow }
function Write-Err { param($msg) Write-Host "X  $msg" -ForegroundColor Red; exit 1 }

Write-Host ""
Write-Host "======================================================"
Write-Host "    KSPT Development Environment Setup (Windows)      "
Write-Host "======================================================"
Write-Host ""

# Detect architecture
$arch = if ([Environment]::Is64BitOperatingSystem) { "x64" } else { "x86" }
Write-Info "Detected: Windows ($arch)"
Write-Host ""

# Step 1: Check Node.js
Write-Info "Step 1/6: Checking Node.js..."
if (Get-Command node -ErrorAction SilentlyContinue) {
    $nodeVersion = node -v
    Write-Success "Node.js $nodeVersion is installed"
} else {
    Write-Err "Node.js is not installed. Please install Node.js 22+ from https://nodejs.org/"
}

# Step 2: Check functions setup
Write-Info "Step 2/6: Checking functions setup..."
if (-not (Test-Path "functions")) {
    Write-Err "functions directory not found. Please clone the complete repository."
}
if (Test-Path (Join-Path "functions" "package.json")) {
    Write-Success "functions/package.json exists"
} else {
    Write-Info "Creating functions/package.json..."
    $packageJson = @'
{
  "name": "functions",
  "type": "module",
  "scripts": {
    "serve": "firebase emulators:start --only functions",
    "deploy": "firebase deploy --only functions",
    "logs": "firebase functions:log"
  },
  "engines": {
    "node": "22"
  },
  "main": "index.js",
  "dependencies": {
    "cors": "^2.8.5",
    "express": "^4.21.2",
    "firebase-admin": "^13.0.2",
    "firebase-functions": "^6.3.0"
  }
}
'@
    $packageJsonPath = Join-Path "functions" "package.json"
    [System.IO.File]::WriteAllText($packageJsonPath, $packageJson)
    Write-Success "Created functions/package.json"
}

# Step 3: Install frontend dependencies
Write-Info "Step 3/6: Installing frontend dependencies..."
if (-not (Test-Path "webpage")) {
    Write-Err "webpage directory not found. Please clone the complete repository."
}
if (Test-Path (Join-Path "webpage" "node_modules")) {
    Write-Success "Frontend dependencies already installed"
} else {
    Push-Location webpage
    npm install
    if ($LASTEXITCODE -ne 0) {
        Pop-Location
        Write-Err "Failed to install frontend dependencies"
    }
    Pop-Location
    Write-Success "Frontend dependencies installed"
}

# Step 4: Install functions dependencies
Write-Info "Step 4/6: Installing functions dependencies..."
if (Test-Path (Join-Path "functions" "node_modules")) {
    Write-Success "Functions dependencies already installed"
} else {
    Push-Location functions
    npm install
    if ($LASTEXITCODE -ne 0) {
        Pop-Location
        Write-Err "Failed to install functions dependencies"
    }
    Pop-Location
    Write-Success "Functions dependencies installed"
}

# Step 5: Check Firebase CLI
Write-Info "Step 5/6: Checking Firebase CLI..."
if (Get-Command firebase -ErrorAction SilentlyContinue) {
    $firebaseVersion = firebase --version
    Write-Success "Firebase CLI $firebaseVersion is installed"
} else {
    Write-Info "Installing Firebase CLI..."
    npm install -g firebase-tools
    if ($LASTEXITCODE -ne 0) {
        Write-Err "Failed to install Firebase CLI"
    }
    Write-Success "Firebase CLI installed"
}

# Check if logged in
Write-Info "Step 6/6: Checking Firebase authentication..."
$null = firebase projects:list 2>&1
if ($LASTEXITCODE -eq 0) {
    Write-Success "Firebase CLI is authenticated"
} else {
    Write-Warn "Firebase CLI is not authenticated"
    $response = Read-Host "Login to Firebase now? (Y/n)"
    if ($response -ne "n" -and $response -ne "N") {
        firebase login
        Write-Success "Firebase login complete"
    }
}

# Set Firebase project
Write-Info "Setting Firebase project..."
$null = firebase use engr49x-kspt 2>&1
if ($LASTEXITCODE -eq 0) {
    Write-Success "Firebase project set to engr49x-kspt"
} else {
    Write-Info "Run 'firebase use engr49x-kspt' to set project"
}

Write-Host ""
Write-Host "======================================================"
Write-Host "    Setup Complete!                                   "
Write-Host "======================================================"
Write-Host ""
Write-Host "Quick Start Commands:"
Write-Host "  npm run dev                   # Start frontend at http://localhost:5173"
Write-Host "  npm run functions:serve       # Start functions emulator"
Write-Host "  npm run deploy                # Deploy to production"
Write-Host ""
Write-Host "Live Site: https://engr49x-kspt.web.app/"

# Optional: Install Python/PDF dependencies
Write-Host ""
Write-Warn "Optional: For PDF processing, you need Python, Poppler, and Tesseract"

# Detect available package manager
$hasWinget = Get-Command winget -ErrorAction SilentlyContinue
$hasChoco = Get-Command choco -ErrorAction SilentlyContinue
$hasScoop = Get-Command scoop -ErrorAction SilentlyContinue

if ($hasWinget) {
    Write-Info "Detected: winget"
    Write-Host "  Run: winget install Python.Python.3.12 oschwartz10612.poppler UB-Mannheim.TesseractOCR"
} elseif ($hasChoco) {
    Write-Info "Detected: Chocolatey"
    Write-Host "  Run: choco install python poppler tesseract -y"
} elseif ($hasScoop) {
    Write-Info "Detected: Scoop"
    Write-Host "  Run: scoop install python poppler tesseract"
} else {
    Write-Warn "No package manager found (winget, Chocolatey, or Scoop)"
    Write-Host ""
    Write-Info "Install a package manager first:"
    Write-Host "  winget: Pre-installed on Windows 11, or get App Installer from Microsoft Store"
    Write-Host "  Chocolatey: Set-ExecutionPolicy Bypass -Scope Process -Force; iex ((irm https://community.chocolatey.org/install.ps1))"
    Write-Host "  Scoop: irm get.scoop.sh | iex"
    Write-Host ""

    # Offer to install Scoop automatically
    $response = Read-Host "Install Scoop now? (Y/n)"
    if ($response -ne "n" -and $response -ne "N") {
        try {
            Write-Info "Installing Scoop..."
            Set-ExecutionPolicy RemoteSigned -Scope CurrentUser -Force
            Invoke-RestMethod get.scoop.sh | Invoke-Expression
            Write-Success "Scoop installed. Run setup again to install dependencies."
        } catch {
            Write-Warn "Failed to install Scoop: $_"
            Write-Info "Install manually: irm get.scoop.sh | iex"
        }
    } else {
        Write-Info "Or install dependencies manually:"
        Write-Host "  Python: https://www.python.org/downloads/"
        Write-Host "  Poppler: https://github.com/oschwartz10612/poppler-windows/releases"
        Write-Host "  Tesseract: https://github.com/UB-Mannheim/tesseract/wiki"
    }
}

Write-Host ""
Write-Host "After installing, run: pip install -r requirements.txt"
