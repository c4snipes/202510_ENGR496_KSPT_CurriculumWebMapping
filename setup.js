#!/usr/bin/env node
/**
 * KSPT Development Environment Setup
 * Cross-platform setup orchestrator that detects OS and runs appropriate setup script.
 *
 * Usage: node setup.js  OR  npm run setup
 */

const { spawn } = require('child_process');
const { platform } = require('os');
const { join } = require('path');
const { existsSync, chmodSync } = require('fs');

function runSetupScript(scriptPath, command) {
  return new Promise((resolve, reject) => {
    const child = spawn(command[0], command.slice(1), {
      stdio: 'inherit',
      shell: true,
      cwd: __dirname
    });

    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`Setup script exited with code ${code}`));
      }
    });

    child.on('error', (err) => {
      reject(err);
    });
  });
}

async function main() {
  const os = platform();
  const scriptDir = __dirname;

  console.log(`\n🚀 KSPT Development Environment Setup`);
  console.log(`📋 Detected OS: ${os}\n`);

  try {
    if (os === 'win32') {
      // Windows - run PowerShell script
      const scriptPath = join(scriptDir, 'setup.ps1');
      if (!existsSync(scriptPath)) {
        throw new Error(`Setup script not found: ${scriptPath}`);
      }
      console.log('Running Windows PowerShell setup...\n');
      await runSetupScript(scriptPath, ['powershell', '-ExecutionPolicy', 'Bypass', '-File', scriptPath]);
    } else if (os === 'darwin' || os === 'linux') {
      // macOS or Linux - run bash script
      const scriptPath = join(scriptDir, 'setup.sh');
      if (!existsSync(scriptPath)) {
        throw new Error(`Setup script not found: ${scriptPath}`);
      }
      // Make executable
      try {
        chmodSync(scriptPath, 0o755);
      } catch (err) {
        console.warn('Warning: Could not make setup.sh executable:', err.message);
      }
      console.log('Running Unix/macOS bash setup...\n');
      await runSetupScript(scriptPath, ['bash', scriptPath]);
    } else {
      throw new Error(`Unsupported operating system: ${os}`);
    }

    console.log('\n✅ Setup completed successfully!');
  } catch (error) {
    console.error('\n❌ Setup failed:', error.message);
    console.error('\nPlease run setup manually:');
    console.error('  macOS/Linux: ./setup.sh');
    console.error('  Windows: .\\setup.ps1');
    console.error('\nFor detailed instructions, see SETUP.md');
    process.exit(1);
  }
}

main();
