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

log_header "KSPT Development Environment Setup"

# 1. Check Node.js
log_header "Checking Node.js Installation"
if ! command_exists node; then
    log_error "Node.js is not installed"
    echo ""
    echo "Please install Node.js v18 or higher:"
    if [[ "$OSTYPE" == "darwin"* ]]; then
        echo "  Using Homebrew: brew install node"
        echo "  Or download from: https://nodejs.org/"
    else
        echo "  Using package manager:"
        echo "    Ubuntu/Debian: curl -fsSL https://deb.nodesource.com/setup_18.x | sudo -E bash - && sudo apt-get install -y nodejs"
        echo "    Fedora: sudo dnf install nodejs"
        echo "  Or download from: https://nodejs.org/"
    fi
    exit 1
fi

NODE_VERSION=$(get_node_version)
if version_ge "$NODE_VERSION" "18.0.0"; then
    log_success "Node.js v$NODE_VERSION installed"
else
    log_error "Node.js v$NODE_VERSION is too old (requires v18+)"
    echo "Please upgrade Node.js to v18 or higher"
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

log_info "Installing root dependencies..."
npm install
log_success "Root dependencies installed"

log_info "Installing webpage dependencies..."
cd webpage && npm install && cd ..
log_success "Webpage dependencies installed"

log_info "Installing functions dependencies..."
cd functions && npm install && cd ..
log_success "Functions dependencies installed"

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

# 7. Firebase authentication
log_header "Firebase Authentication"

echo ""
echo "You need to authenticate with Firebase to deploy and use emulators."
read -p "Login to Firebase now? (y/n) " -n 1 -r
echo ""

if [[ $REPLY =~ ^[Yy]$ ]]; then
    firebase login
    log_success "Firebase authentication complete"
else
    log_warning "Skipped Firebase login. Run 'firebase login' manually when ready."
fi

# 8. Firebase project selection
log_header "Firebase Project Configuration"

if [[ -f ".firebaserc" ]]; then
    PROJECT_ID=$(grep "default" .firebaserc | sed 's/.*: "\(.*\)".*/\1/')
    log_success "Firebase project already configured: $PROJECT_ID"
else
    echo ""
    echo "You need to select or create a Firebase project."
    read -p "Configure Firebase project now? (y/n) " -n 1 -r
    echo ""

    if [[ $REPLY =~ ^[Yy]$ ]]; then
        firebase use --add
        log_success "Firebase project configured"
    else
        log_warning "Skipped project configuration. Run 'firebase use --add' manually."
    fi
fi

# 9. Build verification
log_header "Verifying Setup"

log_info "Running production build test..."
npm run build

if [[ $? -eq 0 ]]; then
    log_success "Production build completed successfully"
else
    log_error "Production build failed. Check the errors above."
    exit 1
fi

# 10. Success message
log_header "Setup Complete!"

echo ""
echo -e "${GREEN}🎉 Your KSPT development environment is ready!${NC}"
echo ""
echo "Next steps:"
echo ""
echo "  1. Update Firebase credentials in: webpage/.env"
echo "  2. Start development server:       npm run dev"
echo "  3. View in browser:                http://localhost:5173"
echo ""
echo "Useful commands:"
echo "  npm run dev              - Start development server"
echo "  npm run build            - Build for production"
echo "  npm run check            - Run TypeScript validation"
echo "  npm run lint             - Check code formatting"
echo "  npm run format           - Auto-format code"
echo "  npm run functions:serve  - Start Firebase emulators"
echo "  npm run deploy           - Deploy to Firebase"
echo ""
echo "For more information, see SETUP.md and FEATURES.md"
echo ""
