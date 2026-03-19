#!/usr/bin/env node
/**
 * KSPT Doctor — diagnoses common environment issues.
 *
 * Usage: node scripts/doctor.js  OR  npm run doctor
 *
 * Only runs hardcoded commands (no user input).
 */

const { execFileSync } = require('child_process');
const { existsSync } = require('fs');
const { join } = require('path');

const root = join(__dirname, '..');
let issues = 0;

function check(label, fn) {
  try {
    const result = fn();
    console.log(`  ✓ ${label}: ${result}`);
  } catch (err) {
    console.error(`  ✗ ${label}: ${err.message || 'not found'}`);
    issues++;
  }
}

console.log('\n🩺 KSPT Doctor\n');

// Runtime checks
console.log('Runtime:');
check('Node.js', () => execFileSync('node', ['--version'], { encoding: 'utf8' }).trim());
check('npm', () => execFileSync('npm', ['--version'], { encoding: 'utf8' }).trim());

check('Firebase CLI', () => {
  try {
    return execFileSync('firebase', ['--version'], { encoding: 'utf8' }).trim();
  } catch {
    throw new Error('not installed — run: npm install -g firebase-tools');
  }
});

check('Java (for emulators)', () => {
  try {
    const out = execFileSync('java', ['-version'], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
    return out.split('\n')[0] || 'found';
  } catch {
    throw new Error('not installed — emulators need Java');
  }
});

// Dependencies
console.log('\nDependencies:');
const moduleDirs = [
  { dir: 'node_modules', fix: 'npm install' },
  { dir: 'webpage/node_modules', fix: 'cd webpage && npm install' },
  { dir: 'functions/node_modules', fix: 'cd functions && npm install' },
];
for (const { dir, fix } of moduleDirs) {
  check(dir, () => {
    if (!existsSync(join(root, dir))) throw new Error(`missing — run: ${fix}`);
    return 'installed';
  });
}

// Config files
console.log('\nConfiguration:');
const configs = ['firebase.json', '.firebaserc', 'webpage/svelte.config.js'];
for (const file of configs) {
  check(file, () => {
    if (!existsSync(join(root, file))) throw new Error('missing');
    return 'exists';
  });
}

// Emulator ports
console.log('\nEmulator ports (check if free):');
const ports = [
  { port: 4000, name: 'Emulator UI' },
  { port: 8080, name: 'Firestore' },
  { port: 9099, name: 'Auth' },
  { port: 5173, name: 'Vite dev server' },
];
for (const { port, name } of ports) {
  check(`${name} (:${port})`, () => {
    try {
      execFileSync('lsof', ['-i', `:${port}`, '-t'], { encoding: 'utf8' });
      throw new Error(`port ${port} is in use`);
    } catch (err) {
      if (err.message.includes('in use')) throw err;
      return 'free';
    }
  });
}

console.log(`\n${issues === 0 ? '✅ No issues found.' : `⚠️  ${issues} issue(s) found.`}\n`);
if (issues > 0) process.exit(1);
