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

log_header "KSPT Development Environment Setup"

# 1. Check Node.js
log_header "Checking Node.js Installation"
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
    echo "Please upgrade Node.js to v18 or v20"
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

# 3. Check/Install Firebase CLI
log_header "Checking Firebase CLI"
if ! command_exists firebase; then
    log_warning "Firebase CLI not found. Installing globally..."
    npm install -g firebase-tools
    log_success "Firebase CLI installed"
else
    FIREBASE_VERSION=$(firebase --version 2>/dev/null)
    log_success "Firebase CLI v$FIREBASE_VERSION installed"
fi

# 4. Check Git configuration
log_header "Checking Git Configuration"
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
log_header "Installing Dependencies"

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

# 6. Setup environment files
log_header "Setting Up Environment Files"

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

# 7. Firebase authentication (optional - check if already logged in)
log_header "Firebase Configuration"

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

# 8. Build verification (quick check only)
log_header "Verifying Setup"

log_info "Checking build configuration..."
if [[ -f "webpage/vite.config.ts" ]] && [[ -f "webpage/svelte.config.js" ]]; then
    log_success "Build configuration looks good"
    log_info "Skipping full build test to save time. Run 'npm run build' manually to test."
else
    log_warning "Build configuration files not found"
fi

# 9. Success message
log_header "Setup Complete!"

echo ""
echo -e "${GREEN}🎉 Your KSPT development environment is ready!${NC}"
echo ""
echo "Quick Start:"
echo "  npm run dev              - Start development server → http://localhost:5173"
echo "  npm run build            - Build for production"
echo "  npm run functions:serve  - Start Firebase emulators"
echo ""
echo "Next steps:"
echo "  1. Update Firebase credentials: webpage/.env (if not already done)"
echo "  2. Authenticate Firebase: firebase login (if not already done)"
echo "  3. Select project: firebase use --add (if not already done)"
echo ""
