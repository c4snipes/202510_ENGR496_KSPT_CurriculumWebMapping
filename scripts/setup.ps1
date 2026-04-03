#
# KSPT Development Environment Setup - Windows PowerShell
# Comprehensive onboarding script for new developers
#

$ErrorActionPreference = "Stop"

# Navigate to project root (one level up from scripts/)
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Split-Path -Parent $ScriptDir
Set-Location $ProjectRoot

# Logging functions
function Write-Info { param($msg) Write-Host "i $msg" -ForegroundColor Blue }
function Write-Success { param($msg) Write-Host "v $msg" -ForegroundColor Green }
function Write-Warn { param($msg) Write-Host "! $msg" -ForegroundColor Yellow }
function Write-Err { param($msg) Write-Host "x $msg" -ForegroundColor Red }
function Write-Header {
    param($msg)
    Write-Host ""
    Write-Host ("=" * 60) -ForegroundColor Blue
    Write-Host "  $msg" -ForegroundColor Blue
    Write-Host ("=" * 60) -ForegroundColor Blue
    Write-Host ""
}

# Check if command exists
function Test-CommandExists {
    param($command)
    $null = Get-Command $command -ErrorAction SilentlyContinue
    return $?
}

# Version comparison
function Test-VersionGE {
    param([string]$version, [string]$minimum)
    return [version]$version -ge [version]$minimum
}

# Check if npm dependencies are already installed and up-to-date
function Test-NeedsNpmInstall {
    param([string]$dir = ".")

    $packageJson = Join-Path $dir "package.json"
    $packageLock = Join-Path $dir "package-lock.json"
    $nodeModules = Join-Path $dir "node_modules"

    if (-not (Test-Path $nodeModules)) { return $true }
    if (-not (Test-Path $packageLock)) { return $true }

    $packageJsonTime = (Get-Item $packageJson).LastWriteTime
    $packageLockTime = (Get-Item $packageLock).LastWriteTime
    if ($packageJsonTime -gt $packageLockTime) { return $true }

    $nodeModulesTime = (Get-Item $nodeModules).LastWriteTime
    if ($packageJsonTime -gt $nodeModulesTime) { return $true }

    return $false
}

Write-Header "KSPT Development Environment Setup"
Write-Info "Project root: $ProjectRoot"

# 1. Check Node.js
Write-Header "1. Checking Node.js"
if (Test-CommandExists node) {
    $nodeVersion = (node -v).TrimStart('v')
    if (Test-VersionGE $nodeVersion "20.0.0") {
        Write-Success "Node.js v$nodeVersion installed"
    } else {
        Write-Err "Node.js v$nodeVersion is too old (requires v20+)"
        Write-Host "Please upgrade: https://nodejs.org/"
        exit 1
    }
} else {
    Write-Err "Node.js is not installed"
    Write-Host ""
    Write-Host "Please install Node.js v20 or higher:"
    Write-Host "  Download from: https://nodejs.org/"
    Write-Host "  Or using winget: winget install OpenJS.NodeJS"
    exit 1
}

# 2. Check npm
Write-Info "Checking npm..."
if (Test-CommandExists npm) {
    $npmVersion = npm -v
    Write-Success "npm v$npmVersion installed"
} else {
    Write-Err "npm is not installed (should come with Node.js)"
    exit 1
}

# 3. Check Java (required for Firebase emulators)
Write-Header "2. Checking Java"
if (Test-CommandExists java) {
    $javaVersionOutput = java -version 2>&1 | Select-Object -First 1
    Write-Success "Java installed: $javaVersionOutput"
    Write-Info "Java 17+ required for Firebase emulators"
} else {
    Write-Warn "Java not found - required for Firebase emulators"
    Write-Host "  Install from: https://adoptium.net/ (Temurin JDK 17)"
    Write-Host "  Or: winget install EclipseAdoptium.Temurin.17.JDK"
    Write-Host "  Firebase emulators will not work without Java."
}

# 4. Check/Install Firebase CLI
Write-Header "3. Checking Firebase CLI"
if (Test-CommandExists firebase) {
    $firebaseVersion = firebase --version
    Write-Success "Firebase CLI v$firebaseVersion installed"
} else {
    Write-Warn "Firebase CLI not found. Installing globally..."
    npm install -g firebase-tools
    if ($LASTEXITCODE -eq 0) {
        Write-Success "Firebase CLI installed"
    } else {
        Write-Err "Failed to install Firebase CLI"
        exit 1
    }
}

# 5. Check Git configuration
Write-Header "4. Checking Git"
if (Test-CommandExists git) {
    Write-Success "Git is installed"

    $gitUser = git config --global user.name 2>$null
    $gitEmail = git config --global user.email 2>$null

    if ([string]::IsNullOrEmpty($gitUser) -or [string]::IsNullOrEmpty($gitEmail)) {
        Write-Warn "Git user not configured"
        Write-Host ""
        $inputName = Read-Host "Enter your name for Git commits"
        $inputEmail = Read-Host "Enter your email for Git commits"
        git config --global user.name $inputName
        git config --global user.email $inputEmail
        Write-Success "Git configured with: $inputName <$inputEmail>"
    } else {
        Write-Success "Git configured: $gitUser <$gitEmail>"
    }
} else {
    Write-Err "Git is not installed"
    Write-Host "Please install Git from: https://git-scm.com/download/win"
    exit 1
}

# 5. Install dependencies
Write-Header "5. Installing Dependencies"

if (Test-NeedsNpmInstall ".") {
    Write-Info "Installing root dependencies..."
    npm install --prefer-offline --no-audit
    if ($LASTEXITCODE -ne 0) {
        Write-Err "Failed to install root dependencies"
        exit 1
    }
    Write-Success "Root dependencies installed"
} else {
    Write-Success "Root dependencies already up-to-date (skipped)"
}

if (Test-Path "webpage") {
    if (Test-NeedsNpmInstall "webpage") {
        Write-Info "Installing webpage dependencies..."
        Push-Location webpage
        npm install --prefer-offline --no-audit
        $exitCode = $LASTEXITCODE
        Pop-Location

        if ($exitCode -ne 0) {
            Write-Warn "Initial install failed, clearing node_modules and retrying..."
            Remove-Item -Recurse -Force "webpage\node_modules" -ErrorAction SilentlyContinue
            Push-Location webpage
            npm install --prefer-offline --no-audit
            $exitCode = $LASTEXITCODE
            Pop-Location

            if ($exitCode -ne 0) {
                Write-Err "Failed to install webpage dependencies"
                exit 1
            }
        }
        Write-Success "Webpage dependencies installed"
    } else {
        Write-Success "Webpage dependencies already up-to-date (skipped)"
    }
} else {
    Write-Warn "webpage directory not found, skipping"
}

if (Test-Path "functions") {
    if (Test-NeedsNpmInstall "functions") {
        Write-Info "Installing functions dependencies..."
        Push-Location functions
        npm install --prefer-offline --no-audit
        $exitCode = $LASTEXITCODE
        Pop-Location

        if ($exitCode -ne 0) {
            Write-Warn "Initial install failed, clearing node_modules and retrying..."
            Remove-Item -Recurse -Force "functions\node_modules" -ErrorAction SilentlyContinue
            Push-Location functions
            npm install --prefer-offline --no-audit
            $exitCode = $LASTEXITCODE
            Pop-Location

            if ($exitCode -ne 0) {
                Write-Err "Failed to install functions dependencies"
                exit 1
            }
        }
        Write-Success "Functions dependencies installed"
    } else {
        Write-Success "Functions dependencies already up-to-date (skipped)"
    }
} else {
    Write-Warn "functions directory not found, skipping"
}

# 6. Install Playwright browsers for E2E testing
Write-Header "6. Installing Playwright Browsers"
if (Test-Path "webpage\node_modules\@playwright") {
    Write-Info "Installing Playwright browsers (Chromium, Firefox)..."
    Push-Location webpage
    npx playwright install chromium firefox 2>$null
    $exitCode = $LASTEXITCODE
    Pop-Location

    if ($exitCode -eq 0) {
        Write-Success "Playwright browsers installed"
    } else {
        Write-Warn "Playwright browser install failed - run 'cd webpage && npx playwright install' manually"
    }
} else {
    Write-Warn "Playwright not found in webpage deps, skipping browser install"
}

# 7. Setup environment files
Write-Header "7. Setting Up Environment Files"

if (-not (Test-Path "webpage\.env")) {
    if (Test-Path "webpage\.env.example") {
        Write-Info "Creating webpage\.env from template..."
        Copy-Item "webpage\.env.example" "webpage\.env"
        Write-Warn "Created webpage\.env - Please update with your Firebase credentials"
        Write-Host "  Edit: webpage\.env"
    } else {
        Write-Warn ".env.example not found, skipping .env creation"
    }
} else {
    Write-Success "webpage\.env already exists"
}

# 8. Firebase configuration (optional - check if already logged in)
Write-Header "8. Firebase Configuration"

$null = firebase projects:list 2>$null
if ($LASTEXITCODE -eq 0) {
    Write-Success "Firebase CLI is authenticated"

    if (Test-Path ".firebaserc") {
        try {
            $firebaserc = Get-Content ".firebaserc" | ConvertFrom-Json
            $projectId = $firebaserc.projects.default
            if ($projectId) {
                Write-Success "Firebase project already configured: $projectId"
            }
        } catch {
            # Ignore JSON parsing errors
        }
    }
} else {
    Write-Warn "Firebase CLI not authenticated. Run 'firebase login' to authenticate."
    Write-Info "After login, run 'firebase use --add' to select a project."
}

# 9. Verify setup
Write-Header "9. Verifying Setup"

Write-Info "Checking build configuration..."
if ((Test-Path "webpage\vite.config.ts") -and (Test-Path "webpage\svelte.config.js")) {
    Write-Success "Build configuration looks good"
} else {
    Write-Warn "Build configuration files not found"
}

# Quick test run
Write-Info "Running unit tests..."
Push-Location functions
npx vitest run 2>$null | Out-Null
$funcResult = $LASTEXITCODE
Pop-Location
Push-Location webpage
npx vitest run 2>$null | Out-Null
$webResult = $LASTEXITCODE
Pop-Location

if ($funcResult -eq 0 -and $webResult -eq 0) {
    Write-Success "All unit tests pass"
} else {
    Write-Warn "Some unit tests failed - run 'npm test' for details"
}

# 10. Success message
Write-Header "Setup Complete!"

Write-Host ""
Write-Host "Your KSPT development environment is ready!" -ForegroundColor Green
Write-Host ""
Write-Host "Quick Start:"
Write-Host "  npm run dev        Start dev server + Firebase emulators (ports auto-resolved)"
Write-Host "  npm run build      Build for production"
Write-Host "  npm test           Run all unit tests (functions + webpage)"
Write-Host "  npm run test:e2e   Run Playwright E2E tests (Chromium + Firefox)"
Write-Host ""
Write-Host "Next steps:"
Write-Host "  1. Update Firebase credentials: webpage\.env (if not already done)"
Write-Host "  2. Authenticate Firebase: firebase login (if not already done)"
Write-Host "  3. Select project: firebase use --add (if not already done)"
Write-Host ""
