/**
 * Pre-dev script — checks that required tools are available
 * before starting the dev environment.
 */
import { execSync } from 'child_process';

const required = [
  { cmd: 'firebase --version', name: 'Firebase CLI' },
  { cmd: 'node --version', name: 'Node.js' },
];

let ok = true;

for (const { cmd, name } of required) {
  try {
    const version = execSync(cmd, { encoding: 'utf8' }).trim();
    console.log(`✓ ${name}: ${version}`);
  } catch {
    console.error(`✗ ${name} not found — please install it first.`);
    ok = false;
  }
}

if (!ok) {
  console.error('\nMissing dependencies. Run `npm run setup` to install them.');
  process.exit(1);
}

console.log('\nAll checks passed — starting dev environment.\n');
