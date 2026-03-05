#
# KSPT Development Environment Setup - Windows PowerShell
# Comprehensive onboarding script for new developers
#

$ErrorActionPreference = "Stop"

# Change to script directory
Set-Location $PSScriptRoot

# Logging functions
function Write-Info { param($msg) Write-Host "ℹ $msg" -ForegroundColor Blue }
function Write-Success { param($msg) Write-Host "✓ $msg" -ForegroundColor Green }
function Write-Warning { param($msg) Write-Host "⚠ $msg" -ForegroundColor Yellow }
function Write-Error-Custom { param($msg) Write-Host "✗ $msg" -ForegroundColor Red }
function Write-Header {
    param($msg)
    Write-Host ""
    Write-Host "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━" -ForegroundColor Blue
    Write-Host "  $msg" -ForegroundColor Blue
    Write-Host "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━" -ForegroundColor Blue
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

    # If node_modules doesn't exist, install needed
    if (-not (Test-Path $nodeModules)) {
        return $true
    }

    # If package-lock.json doesn't exist, install needed
    if (-not (Test-Path $packageLock)) {
        return $true
    }

    # If package.json is newer than package-lock.json, install needed
    $packageJsonTime = (Get-Item $packageJson).LastWriteTime
    $packageLockTime = (Get-Item $packageLock).LastWriteTime
    if ($packageJsonTime -gt $packageLockTime) {
        return $true
    }

    # If package.json is newer than node_modules, install needed
    $nodeModulesTime = (Get-Item $nodeModules).LastWriteTime
    if ($packageJsonTime -gt $nodeModulesTime) {
        return $true
    }

    # Dependencies appear up-to-date
    return $false
}

Write-Header "KSPT Development Environment Setup"

# 1. Check Node.js
Write-Header "Checking Node.js Installation"
if (Test-CommandExists node) {
    $nodeVersion = (node -v).TrimStart('v')
    if (Test-VersionGE $nodeVersion "20.0.0") {
        Write-Success "Node.js v$nodeVersion installed"
    } else {
        Write-Error-Custom "Node.js v$nodeVersion is too old (requires v20+)"
        Write-Host "Please upgrade Node.js to v20 or higher"
        exit 1
    }
} else {
    Write-Error-Custom "Node.js is not installed"
    Write-Host ""
    Write-Host "Please install Node.js v22 or higher:"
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
    Write-Error-Custom "npm is not installed (should come with Node.js)"
    exit 1
}

# 3. Check/Install Firebase CLI
Write-Header "Checking Firebase CLI"
if (Test-CommandExists firebase) {
    $firebaseVersion = firebase --version
    Write-Success "Firebase CLI v$firebaseVersion installed"
} else {
    Write-Warning "Firebase CLI not found. Installing globally..."
    npm install -g firebase-tools
    if ($LASTEXITCODE -eq 0) {
        Write-Success "Firebase CLI installed"
    } else {
        Write-Error-Custom "Failed to install Firebase CLI"
        exit 1
    }
}

# 4. Check Git configuration
Write-Header "Checking Git Configuration"
if (Test-CommandExists git) {
    Write-Success "Git is installed"

    $gitUser = git config --global user.name 2>$null
    $gitEmail = git config --global user.email 2>$null

    if ([string]::IsNullOrEmpty($gitUser) -or [string]::IsNullOrEmpty($gitEmail)) {
        Write-Warning "Git user not configured"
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
    Write-Error-Custom "Git is not installed"
    Write-Host "Please install Git from: https://git-scm.com/download/win"
    exit 1
}

# 5. Install dependencies
Write-Header "Installing Dependencies"

if (Test-NeedsNpmInstall ".") {
    Write-Info "Installing root dependencies..."
    npm install --prefer-offline --no-audit
    if ($LASTEXITCODE -ne 0) {
        Write-Error-Custom "Failed to install root dependencies"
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
            Write-Warning "Initial install failed, clearing node_modules and retrying..."
            Remove-Item -Recurse -Force "webpage\node_modules" -ErrorAction SilentlyContinue
            Push-Location webpage
            npm install --prefer-offline --no-audit
            $exitCode = $LASTEXITCODE
            Pop-Location

            if ($exitCode -ne 0) {
                Write-Error-Custom "Failed to install webpage dependencies"
                exit 1
            }
        }
        Write-Success "Webpage dependencies installed"
    } else {
        Write-Success "Webpage dependencies already up-to-date (skipped)"
    }
} else {
    Write-Warning "webpage directory not found, skipping"
}

if (Test-Path "functions") {
    if (Test-NeedsNpmInstall "functions") {
        Write-Info "Installing functions dependencies..."
        Push-Location functions
        npm install --prefer-offline --no-audit
        $exitCode = $LASTEXITCODE
        Pop-Location

        if ($exitCode -ne 0) {
            Write-Warning "Initial install failed, clearing node_modules and retrying..."
            Remove-Item -Recurse -Force "functions\node_modules" -ErrorAction SilentlyContinue
            Push-Location functions
            npm install --prefer-offline --no-audit
            $exitCode = $LASTEXITCODE
            Pop-Location

            if ($exitCode -ne 0) {
                Write-Error-Custom "Failed to install functions dependencies"
                exit 1
            }
        }
        Write-Success "Functions dependencies installed"
    } else {
        Write-Success "Functions dependencies already up-to-date (skipped)"
    }
} else {
    Write-Warning "functions directory not found, skipping"
}

# 6. Setup environment files
Write-Header "Setting Up Environment Files"

if (-not (Test-Path "webpage\.env")) {
    if (Test-Path "webpage\.env.example") {
        Write-Info "Creating webpage\.env from template..."
        Copy-Item "webpage\.env.example" "webpage\.env"
        Write-Warning "Created webpage\.env - Please update with your Firebase credentials"
        Write-Host "  Edit: webpage\.env"
    } else {
        Write-Warning ".env.example not found, skipping .env creation"
    }
} else {
    Write-Success "webpage\.env already exists"
}

# 7. Firebase configuration (optional - check if already logged in)
Write-Header "Firebase Configuration"

# Check if already logged in and project configured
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
    Write-Warning "Firebase CLI not authenticated. Run 'firebase login' to authenticate."
    Write-Info "After login, run 'firebase use --add' to select a project."
}

# 8. Build verification (quick check only)
Write-Header "Verifying Setup"

Write-Info "Checking build configuration..."
if ((Test-Path "webpage\vite.config.ts") -and (Test-Path "webpage\svelte.config.js")) {
    Write-Success "Build configuration looks good"
    Write-Info "Skipping full build test to save time. Run 'npm run build' manually to test."
} else {
    Write-Warning "Build configuration files not found"
}

# 9. Success message
Write-Header "Setup Complete!"

Write-Host ""
Write-Host "🎉 Your KSPT development environment is ready!" -ForegroundColor Green
Write-Host ""
Write-Host "Quick Start:"
Write-Host "  npm run dev              - Start development server → http://localhost:5173"
Write-Host "  npm run build            - Build for production"
Write-Host "  npm run functions:serve  - Start Firebase emulators"
Write-Host ""
Write-Host "Next steps:"
Write-Host "  1. Update Firebase credentials: webpage\.env (if not already done)"
Write-Host "  2. Authenticate Firebase: firebase login (if not already done)"
Write-Host "  3. Select project: firebase use --add (if not already done)"
Write-Host ""
