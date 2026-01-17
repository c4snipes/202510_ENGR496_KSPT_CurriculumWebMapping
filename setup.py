#!/usr/bin/env python3
"""
KSPT Development Environment Setup
Auto-detects OS and architecture, then runs the appropriate setup script.

Usage: python setup.py
"""

import os
import platform
import subprocess
import sys

def get_system_info():
    """Detect OS and architecture."""
    system = platform.system().lower()
    machine = platform.machine().lower()

    # Normalize OS
    if system == "darwin":
        os_name = "macos"
    elif system == "windows":
        os_name = "windows"
    elif system == "linux":
        os_name = "linux"
    else:
        os_name = "unknown"

    # Normalize architecture
    if machine in ("x86_64", "amd64"):
        arch = "x64"
    elif machine in ("arm64", "aarch64"):
        arch = "arm64"
    elif machine in ("i386", "i686"):
        arch = "x86"
    else:
        arch = machine

    return os_name, arch

def main():
    # Get script directory
    script_dir = os.path.dirname(os.path.abspath(__file__))
    os.chdir(script_dir)

    # Detect system
    os_name, arch = get_system_info()

    # Run appropriate setup script
    if os_name == "windows":
        setup_script = os.path.join(script_dir, "setup.ps1")
        if os.path.exists(setup_script):
            print("Running Windows PowerShell setup...")
            subprocess.run(["powershell", "-ExecutionPolicy", "Bypass", "-File", setup_script], check=True)
        else:
            print(f"Error: {setup_script} not found")
            sys.exit(1)

    elif os_name in ("macos", "linux"):
        setup_script = os.path.join(script_dir, "setup.sh")
        if os.path.exists(setup_script):
            # Make executable and run
            os.chmod(setup_script, 0o755)
            subprocess.run(["bash", setup_script], check=True)
        else:
            print(f"Error: {setup_script} not found")
            sys.exit(1)

    else:
        print(f"Error: Unsupported OS '{os_name}'.")
        print("Automated setup is only available for macOS, Linux, and Windows.")
        print("\nPlease run setup manually:")
        print("  macOS/Linux: ./setup.sh")
        print("  Windows: .\\setup.ps1")
        sys.exit(1)

if __name__ == "__main__":
    main()
