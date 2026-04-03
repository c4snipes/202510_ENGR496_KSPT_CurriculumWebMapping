#!/usr/bin/env node
/**
 * run-with-emulators.mjs
 *
 * Starts Firebase emulators with dynamic ports (via ports.mjs find) and runs a given command
 * inside the emulator context. Emulators are automatically torn down afterward.
 *
 * Usage:
 *   node scripts/run-with-emulators.mjs                 # runs default command (npm run test:e2e --prefix webpage)
 *   node scripts/run-with-emulators.mjs npm test        # runs `npm test` with emulators
 *   node scripts/run-with-emulators.mjs seed            # seeds emulator from prod (dev mode) — requires emulators already running
 *   node scripts/run-with-emulators.mjs seed:users      # seeds only Users collection — requires emulators already running
 *   node scripts/run-with-emulators.mjs seed:ci         # seeds CI fixtures — requires emulators already running
 */

import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const DEFAULT_CMD = ["npm", "run", "test:e2e", "--prefix", "webpage"];
const firebaseCmd = process.platform === "win32" ? "firebase.cmd" : "firebase";
const seedScript = join(__dirname, "seed.mjs");

/**
 * Run a command synchronously, inheriting stdio.
 */
function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { stdio: "inherit", ...opts });
  if (res.error) {
    console.error(res.error?.message || res.error);
    process.exit(1);
  }
  if (res.status !== 0) process.exit(res.status ?? 1);
}

// 1) Resolve ports and write firebase-dev.json (unless skipping emulators)
const userArgs = process.argv.slice(2);
const noEmu =
  userArgs.includes("--no-emu") || process.env.EMULATORS_RUNNING === "1";
if (!noEmu) {
  run(process.execPath, [join(__dirname, "ports.mjs"), "find"]);
}

// 2) Determine mode
const filteredArgs = userArgs.filter((a) => a !== "--no-emu");
const subcommand = filteredArgs[0];
const seedModes = {
  seed: "dev",
  "seed:dev": "dev",
  "seed:ci": "ci",
  "seed:users": "users",
};

if (seedModes[subcommand]) {
  const mode = seedModes[subcommand];
  console.log(
    `\nSeeding emulators (mode: ${mode}). Ensure emulators are running (or start them separately) before seeding.\n`,
  );
  run(process.execPath, [seedScript, mode]);
  process.exit(0);
}

// 3) Run generic command (optionally skip emulators)
const cmd = filteredArgs.length ? filteredArgs : DEFAULT_CMD;

if (noEmu) {
  console.log(
    `\n--no-emu set; running command without starting emulators: ${cmd.join(
      " ",
    )}\n`,
  );
  run(cmd[0], cmd.slice(1), { cwd: ROOT, shell: false });
  process.exit(0);
}

if (process.env.EMULATORS_RUNNING === "1") {
  console.log(
    `\nEMULATORS_RUNNING=1 set; running command without starting emulators: ${cmd.join(
      " ",
    )}\n`,
  );
  run(cmd[0], cmd.slice(1), { cwd: ROOT, shell: false });
  process.exit(0);
}

console.log(`\nRunning with emulators: ${cmd.join(" ")}\n`);

const cmdString = cmd.join(" ");
const emuArgs = [
  "emulators:exec",
  "--project",
  "engr49x-kspt",
  "--config",
  join(ROOT, "firebase-dev.json"),
  "--only",
  "firestore,functions,auth",
  "--",
  cmdString,
];

process.env.EMULATORS_RUNNING = "1";
run(firebaseCmd, emuArgs, {
  shell: false,
  env: { ...process.env, EMULATORS_RUNNING: "1" },
});
