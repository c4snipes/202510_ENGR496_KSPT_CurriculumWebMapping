#!/bin/bash

# KSPT Development Environment Setup
# Cross-platform setup script (macOS and Linux)

set -e

# Change to project root (script's directory)
cd "$(dirname "$0")"

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[0;33m'
NC='\033[0m' # No Color

info() { echo -e "${BLUE}i${NC}  $1"; }
success() { echo -e "${GREEN}✓${NC}  $1"; }
warn() { echo -e "${YELLOW}!${NC}  $1"; }
error() { echo -e "${RED}✗${NC}  $1"; exit 1; }

# Detect OS
detect_os() {
    case "$(uname -s)" in
        Darwin) OS="macOS" ;;
        Linux)  OS="Linux" ;;
        *)      OS="unknown" ;;
    esac
}

# Detect architecture
detect_arch() {
    case "$(uname -m)" in
        x86_64)  ARCH="x64" ;;
        arm64)   ARCH="arm64" ;;
        aarch64) ARCH="arm64" ;;
        *)       ARCH="unknown" ;;
    esac
}

# Detect available package manager
detect_pkg_manager() {
    if [ "$OS" = "macOS" ]; then
        if command -v brew &> /dev/null; then
            PKG_MANAGER="brew"
        elif command -v port &> /dev/null; then
            PKG_MANAGER="port"
        else
            PKG_MANAGER="none"
        fi
    elif [ "$OS" = "Linux" ]; then
        if command -v apt-get &> /dev/null; then
            PKG_MANAGER="apt"
        elif command -v dnf &> /dev/null; then
            PKG_MANAGER="dnf"
        elif command -v pacman &> /dev/null; then
            PKG_MANAGER="pacman"
        elif command -v zypper &> /dev/null; then
            PKG_MANAGER="zypper"
        elif command -v brew &> /dev/null; then
            PKG_MANAGER="brew"
        else
            PKG_MANAGER="none"
        fi
    else
        PKG_MANAGER="none"
    fi
}

# Install system dependencies
install_system_deps() {
    info "Installing system dependencies ($OS $ARCH)..."
    detect_pkg_manager

    case $PKG_MANAGER in
        brew)
            info "Using Homebrew..."
            # Check/install poppler
            if ! command -v pdftotext &> /dev/null; then
                info "Installing poppler..."
                brew install poppler
            else
                success "poppler already installed"
            fi
            # Check/install tesseract
            if ! command -v tesseract &> /dev/null; then
                info "Installing tesseract..."
                brew install tesseract
            else
                success "tesseract already installed"
            fi
            ;;
        port)
            info "Using MacPorts..."
            # Check/install poppler
            if ! command -v pdftotext &> /dev/null; then
                info "Installing poppler..."
                sudo port install poppler
            else
                success "poppler already installed"
            fi
            # Check/install tesseract
            if ! command -v tesseract &> /dev/null; then
                info "Installing tesseract..."
                sudo port install tesseract
            else
                success "tesseract already installed"
            fi
            ;;
        apt)
            info "Using apt (Debian/Ubuntu)..."
            # Check/install poppler
            if ! command -v pdftotext &> /dev/null; then
                info "Installing poppler-utils..."
                sudo apt-get update && sudo apt-get install -y poppler-utils
            else
                success "poppler already installed"
            fi
            # Check/install tesseract
            if ! command -v tesseract &> /dev/null; then
                info "Installing tesseract..."
                sudo apt-get install -y tesseract-ocr
            else
                success "tesseract already installed"
            fi
            ;;
        dnf)
            info "Using dnf (Fedora/RHEL)..."
            # Check/install poppler
            if ! command -v pdftotext &> /dev/null; then
                info "Installing poppler-utils..."
                sudo dnf install -y poppler-utils
            else
                success "poppler already installed"
            fi
            # Check/install tesseract
            if ! command -v tesseract &> /dev/null; then
                info "Installing tesseract..."
                sudo dnf install -y tesseract
            else
                success "tesseract already installed"
            fi
            ;;
        pacman)
            info "Using pacman (Arch Linux)..."
            # Check/install poppler
            if ! command -v pdftotext &> /dev/null; then
                info "Installing poppler..."
                sudo pacman -S --noconfirm poppler
            else
                success "poppler already installed"
            fi
            # Check/install tesseract
            if ! command -v tesseract &> /dev/null; then
                info "Installing tesseract..."
                sudo pacman -S --noconfirm tesseract
            else
                success "tesseract already installed"
            fi
            ;;
        zypper)
            info "Using zypper (openSUSE)..."
            # Check/install poppler
            if ! command -v pdftotext &> /dev/null; then
                info "Installing poppler-tools..."
                sudo zypper install -y poppler-tools
            else
                success "poppler already installed"
            fi
            # Check/install tesseract
            if ! command -v tesseract &> /dev/null; then
                info "Installing tesseract..."
                sudo zypper install -y tesseract-ocr
            else
                success "tesseract already installed"
            fi
            ;;
        none)
            if [ "$OS" = "macOS" ]; then
                warn "No package manager found (Homebrew or MacPorts)"
                echo ""
                info "Install a package manager first:"
                echo "  Homebrew (recommended): /bin/bash -c \"\$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)\""
                echo "  MacPorts: https://www.macports.org/install.php"
                echo ""
                # Offer to install Homebrew automatically
                if [ -t 0 ]; then
                    read -p "Install Homebrew now? (Y/n) " -n 1 -r
                    echo
                    if [[ ! $REPLY =~ ^[Nn]$ ]]; then
                        info "Installing Homebrew..."
                        if /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"; then
                            success "Homebrew installed. Run setup again to install dependencies."
                            # Add brew to PATH for this session
                            if [ -f "/opt/homebrew/bin/brew" ]; then
                                eval "$(/opt/homebrew/bin/brew shellenv)"
                            elif [ -f "/usr/local/bin/brew" ]; then
                                eval "$(/usr/local/bin/brew shellenv)"
                            fi
                        else
                            warn "Failed to install Homebrew"
                        fi
                    fi
                fi
            else
                warn "No supported package manager found (apt, dnf, pacman, or zypper)"
            fi
            echo ""
            info "Or install dependencies manually:"
            echo "  Python: https://www.python.org/downloads/"
            echo "  Poppler: https://poppler.freedesktop.org/"
            echo "  Tesseract: https://github.com/tesseract-ocr/tesseract"
            warn "Skipping system dependencies..."
            ;;
    esac

    # Install Python packages via pip
    if command -v pip3 &> /dev/null || command -v pip &> /dev/null; then
        if [ -f "requirements.txt" ]; then
            info "Installing Python packages via pip..."
            if ! pip3 install -r requirements.txt; then
                if ! pip install -r requirements.txt; then
                    warn "pip install failed - check error messages above"
                fi
            fi
        fi
    else
        warn "pip not found. Install Python from https://www.python.org/downloads/"
        info "Then run: pip install -r requirements.txt"
    fi
}

echo ""
echo "╔════════════════════════════════════════════╗"
echo "║   KSPT Development Environment Setup       ║"
echo "╚════════════════════════════════════════════╝"
echo ""

# Detect OS and architecture
detect_os
detect_arch

# Check for Codespaces/container environment
if [ -n "$CODESPACES" ]; then
    info "Detected: GitHub Codespaces ($OS $ARCH)"
elif [ -n "$REMOTE_CONTAINERS" ] || [ -f "/.dockerenv" ]; then
    info "Detected: Container environment ($OS $ARCH)"
else
    info "Detected: $OS ($ARCH)"
fi
echo ""

# Step 1: Check Node.js
info "Step 1/6: Checking Node.js..."
if command -v node &> /dev/null; then
    NODE_VERSION=$(node -v)
    success "Node.js $NODE_VERSION is installed"
else
    error "Node.js is not installed. Please install Node.js 22+ from https://nodejs.org/"
fi

# Step 2: Install system dependencies (optional - for Python PDF processing)
info "Step 2/6: Checking system dependencies..."
if command -v pdftotext &> /dev/null && command -v tesseract &> /dev/null; then
    success "System dependencies already installed"
else
    warn "Optional: PDF processing requires poppler and tesseract"
    # Only prompt if running interactively
    if [ -t 0 ]; then
        read -p "Install system dependencies? (y/N) " -n 1 -r
        echo
        if [[ $REPLY =~ ^[Yy]$ ]]; then
            install_system_deps
        else
            info "Skipping system dependencies (can install later)"
        fi
    else
        info "Skipping system dependencies (run interactively to install)"
    fi
fi

# Step 3: Check functions setup
info "Step 3/6: Checking functions setup..."
if [ ! -d "functions" ]; then
    error "functions directory not found. Please clone the complete repository."
fi
if [ -f "functions/package.json" ]; then
    success "functions/package.json exists"
else
    info "Creating functions/package.json..."
    cat > functions/package.json << 'EOF'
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
EOF
    success "Created functions/package.json"
fi

# Step 4: Install frontend dependencies
info "Step 4/6: Installing frontend dependencies..."
if [ ! -d "webpage" ]; then
    error "webpage directory not found. Please clone the complete repository."
fi
if [ -d "webpage/node_modules" ]; then
    success "Frontend dependencies already installed"
else
    cd webpage
    npm install
    cd ..
    success "Frontend dependencies installed"
fi

# Step 5: Install functions dependencies
info "Step 5/6: Installing functions dependencies..."
if [ -d "functions/node_modules" ]; then
    success "Functions dependencies already installed"
else
    cd functions
    npm install
    cd ..
    success "Functions dependencies installed"
fi

# Step 6: Check Firebase CLI
info "Step 6/6: Checking Firebase CLI..."
if ! command -v firebase &> /dev/null; then
    info "Installing Firebase CLI..."
    npm install -g firebase-tools
    success "Firebase CLI installed"
else
    FIREBASE_VERSION=$(firebase --version)
    success "Firebase CLI $FIREBASE_VERSION is installed"
fi

# Check if logged in
if firebase projects:list &> /dev/null; then
    success "Firebase CLI is authenticated"
else
    warn "Firebase CLI is not authenticated"
    if [ -t 0 ]; then
        read -p "Login to Firebase now? (Y/n) " -n 1 -r
        echo
        if [[ ! $REPLY =~ ^[Nn]$ ]]; then
            firebase login
            success "Firebase login complete"
        fi
    else
        info "Run 'firebase login' to authenticate"
    fi
fi

# Set Firebase project
info "Setting Firebase project..."
firebase use engr49x-kspt 2>/dev/null && success "Firebase project set to engr49x-kspt" || info "Run 'firebase use engr49x-kspt' to set project"

echo ""
echo "╔════════════════════════════════════════════╗"
echo "║   Setup Complete!                          ║"
echo "╚════════════════════════════════════════════╝"
echo ""
echo "Quick Start Commands:"
echo "  npm run dev                   # Start frontend at http://localhost:5173"
echo "  npm run functions:serve       # Start functions emulator"
echo "  npm run deploy                # Deploy to production"
echo ""
echo "Live Site: https://engr49x-kspt.web.app/"
