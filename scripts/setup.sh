#!/usr/bin/env bash
#
# KSPT Development Environment Setup - macOS/Linux
# Comprehensive onboarding script for new developers
#

set -e  # Exit on error

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Logging functions
log_info() {
    echo -e "${BLUE}ℹ${NC} $1"
}

log_success() {
    echo -e "${GREEN}✓${NC} $1"
}

log_warning() {
    echo -e "${YELLOW}⚠${NC} $1"
}

log_error() {
    echo -e "${RED}✗${NC} $1"
}

log_header() {
    echo ""
    echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    echo -e "${BLUE}  $1${NC}"
    echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    echo ""
}

# Check if command exists
command_exists() {
    command -v "$1" >/dev/null 2>&1
}

# Version comparison (simple major.minor check)
version_ge() {
    test "$(printf '%s\n' "$1" "$2" | sort -V | head -n 1)" = "$2"
}

# Get Node.js version
get_node_version() {
    node -v 2>/dev/null | sed 's/v//'
}

# Get npm version
get_npm_version() {
    npm -v 2>/dev/null
}

# Check if npm dependencies are already installed and up-to-date
# Returns 0 if install needed, 1 if already up-to-date
needs_npm_install() {
    local dir="${1:-.}"
    local package_json="$dir/package.json"
    local package_lock="$dir/package-lock.json"
    local node_modules="$dir/node_modules"

    # If node_modules doesn't exist, install needed
    if [[ ! -d "$node_modules" ]]; then
        return 0
    fi

    # If package-lock.json doesn't exist, install needed
    if [[ ! -f "$package_lock" ]]; then
        return 0
    fi

    # If package.json is newer than package-lock.json, install needed
    if [[ "$package_json" -nt "$package_lock" ]]; then
        return 0
    fi

    # If package.json is newer than node_modules, install needed
    if [[ "$package_json" -nt "$node_modules" ]]; then
        return 0
    fi

    # Dependencies appear up-to-date
    return 1
}

# Navigate to project root (one level up from scripts/)
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$PROJECT_ROOT"

log_header "KSPT Development Environment Setup"
log_info "Project root: $PROJECT_ROOT"

# 1. Check Node.js
log_header "1. Checking Node.js"
if ! command_exists node; then
    log_error "Node.js is not installed"
    echo ""
    echo "Please install Node.js v20 or higher:"
    if [[ "$OSTYPE" == "darwin"* ]]; then
        echo "  Using Homebrew: brew install node"
        echo "  Or download from: https://nodejs.org/"
    else
        echo "  Using package manager:"
        echo "    Ubuntu/Debian: curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt-get install -y nodejs"
        echo "    Fedora: sudo dnf install nodejs"
        echo "  Or download from: https://nodejs.org/"
    fi
    exit 1
fi

NODE_VERSION=$(get_node_version)
if version_ge "$NODE_VERSION" "20.0.0"; then
    log_success "Node.js v$NODE_VERSION installed"
else
    log_error "Node.js v$NODE_VERSION is not supported (requires v20 or higher)"
    echo "Please upgrade Node.js: https://nodejs.org/"
    exit 1
fi

# 2. Check npm
log_info "Checking npm..."
if ! command_exists npm; then
    log_error "npm is not installed (should come with Node.js)"
    exit 1
fi

NPM_VERSION=$(get_npm_version)
log_success "npm v$NPM_VERSION installed"

# 3. Check Java (required for Firebase emulators)
log_header "2. Checking Java"
if command_exists java; then
    JAVA_VERSION=$(java -version 2>&1 | head -1 | sed 's/.*"\(.*\)".*/\1/' | cut -d. -f1)
    if [[ "$JAVA_VERSION" -ge 17 ]] 2>/dev/null; then
        log_success "Java $JAVA_VERSION installed (required for Firebase emulators)"
    else
        log_warning "Java $JAVA_VERSION found but v17+ recommended for Firebase emulators"
    fi
else
    log_warning "Java not found — required for Firebase emulators"
    if [[ "$OSTYPE" == "darwin"* ]]; then
        echo "  Install: brew install openjdk@17"
    else
        echo "  Install: sudo apt-get install openjdk-17-jre"
    fi
    echo "  Firebase emulators will not work without Java."
fi

# 4. Check/Install Firebase CLI
log_header "3. Checking Firebase CLI"
if ! command_exists firebase; then
    log_warning "Firebase CLI not found. Installing globally..."
    npm install -g firebase-tools
    log_success "Firebase CLI installed"
else
    FIREBASE_VERSION=$(firebase --version 2>/dev/null)
    log_success "Firebase CLI v$FIREBASE_VERSION installed"
fi

# 5. Check Git configuration
log_header "4. Checking Git"
if ! command_exists git; then
    log_error "Git is not installed"
    echo "Please install Git:"
    if [[ "$OSTYPE" == "darwin"* ]]; then
        echo "  Using Homebrew: brew install git"
    else
        echo "  Using package manager: sudo apt-get install git  OR  sudo dnf install git"
    fi
    exit 1
fi

GIT_USER=$(git config --global user.name || echo "")
GIT_EMAIL=$(git config --global user.email || echo "")

if [[ -z "$GIT_USER" ]] || [[ -z "$GIT_EMAIL" ]]; then
    log_warning "Git user not configured"
    echo ""
    read -p "Enter your name for Git commits: " input_name
    read -p "Enter your email for Git commits: " input_email
    git config --global user.name "$input_name"
    git config --global user.email "$input_email"
    log_success "Git configured with: $input_name <$input_email>"
else
    log_success "Git configured: $GIT_USER <$GIT_EMAIL>"
fi

# 5. Install dependencies
log_header "5. Installing Dependencies"

if needs_npm_install "."; then
    log_info "Installing root dependencies..."
    npm install --prefer-offline --no-audit
    log_success "Root dependencies installed"
else
    log_success "Root dependencies already up-to-date (skipped)"
fi

if [[ -d "webpage" ]]; then
    if needs_npm_install "webpage"; then
        log_info "Installing webpage dependencies..."
        (cd webpage && npm install --prefer-offline --no-audit) || {
            log_warning "Initial install failed, clearing node_modules and retrying..."
            rm -rf webpage/node_modules
            (cd webpage && npm install --prefer-offline --no-audit)
        }
        log_success "Webpage dependencies installed"
    else
        log_success "Webpage dependencies already up-to-date (skipped)"
    fi
else
    log_warning "webpage/ directory not found, skipping"
fi

if [[ -d "functions" ]]; then
    if needs_npm_install "functions"; then
        log_info "Installing functions dependencies..."
        (cd functions && npm install --prefer-offline --no-audit) || {
            log_warning "Initial install failed, clearing node_modules and retrying..."
            rm -rf functions/node_modules
            (cd functions && npm install --prefer-offline --no-audit)
        }
        log_success "Functions dependencies installed"
    else
        log_success "Functions dependencies already up-to-date (skipped)"
    fi
else
    log_warning "functions/ directory not found, skipping"
fi

# 6. Install Playwright browsers for E2E testing
log_header "6. Installing Playwright Browsers"
if [[ -d "webpage/node_modules/@playwright" ]]; then
    log_info "Installing Playwright browsers (Chromium, Firefox)..."
    (cd webpage && npx playwright install --with-deps chromium firefox 2>/dev/null || npx playwright install chromium firefox) && \
        log_success "Playwright browsers installed" || \
        log_warning "Playwright browser install failed — run 'cd webpage && npx playwright install' manually"
else
    log_warning "Playwright not found in webpage deps, skipping browser install"
fi

# 7. Setup environment files
log_header "7. Setting Up Environment Files"

if [[ ! -f "webpage/.env" ]]; then
    if [[ -f "webpage/.env.example" ]]; then
        log_info "Creating webpage/.env from template..."
        cp webpage/.env.example webpage/.env
        log_warning "Created webpage/.env - Please update with your Firebase credentials"
        echo "  Edit: webpage/.env"
    else
        log_warning ".env.example not found, skipping .env creation"
    fi
else
    log_success "webpage/.env already exists"
fi

# 8. Firebase authentication (optional - check if already logged in)
log_header "8. Firebase Configuration"

# Check if already logged in and project configured
if firebase projects:list &>/dev/null; then
    log_success "Firebase CLI is authenticated"

    if [[ -f ".firebaserc" ]]; then
        PROJECT_ID=$(grep "default" .firebaserc 2>/dev/null | sed 's/.*: "\(.*\)".*/\1/')
        if [[ -n "$PROJECT_ID" ]]; then
            log_success "Firebase project already configured: $PROJECT_ID"
        fi
    fi
else
    log_warning "Firebase CLI not authenticated. Run 'firebase login' to authenticate."
    log_info "After login, run 'firebase use --add' to select a project."
fi

# 9. Verify setup
log_header "9. Verifying Setup"

log_info "Checking build configuration..."
if [[ -f "webpage/vite.config.ts" ]] && [[ -f "webpage/svelte.config.js" ]]; then
    log_success "Build configuration looks good"
else
    log_warning "Build configuration files not found"
fi

# Quick test run
log_info "Running unit tests..."
if npm test --prefix functions >/dev/null 2>&1 && npm test --prefix webpage >/dev/null 2>&1; then
    log_success "All unit tests pass"
else
    log_warning "Some unit tests failed — run 'npm test' for details"
fi

# 10. Success message
log_header "Setup Complete!"

echo ""
echo -e "${GREEN}Your KSPT development environment is ready!${NC}"
echo ""
echo "Quick Start:"
echo "  npm run dev        Start dev server + Firebase emulators (ports auto-resolved)"
echo "  npm run build      Build for production"
echo "  npm test           Run all unit tests (functions + webpage)"
echo "  npm run test:e2e   Run Playwright E2E tests (Chromium + Firefox)"
echo ""
echo "Next steps:"
echo "  1. Update Firebase credentials: webpage/.env (if not already done)"
echo "  2. Authenticate Firebase: firebase login (if not already done)"
echo "  3. Select project: firebase use --add (if not already done)"
echo ""
