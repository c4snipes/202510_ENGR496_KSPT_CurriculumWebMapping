#!/usr/bin/env node
/**
 * Ensure webpage dependencies are present for tests/build.
 *
 * - Checks for known missing modules (e.g. min-indent, util-deprecate).
 * - If missing, runs `npm install --prefix webpage`.
 * - If still missing, clears webpage/node_modules and reinstalls once.
 */

import { existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const WEB = join(ROOT, "webpage");
const NODE_MODULES = join(WEB, "node_modules");
const LOCK_FILE = join(WEB, "package-lock.json");

const REQUIRED = [
  join(NODE_MODULES, "min-indent", "index.js"),
  join(NODE_MODULES, "util-deprecate", "node.js"),
];

function missingDeps() {
  return REQUIRED.filter((p) => !existsSync(p));
}

function runInstall() {
  const cmd = process.platform === "win32" ? "npm.cmd" : "npm";
  const args = existsSync(LOCK_FILE)
    ? ["ci", "--prefix", "webpage"]
    : ["install", "--prefix", "webpage"];

  console.log(
    `[ensure-webpage-deps] Running npm ${args[0]} --prefix webpage...`,
  );
  const res = spawnSync(cmd, args, { stdio: "inherit", cwd: ROOT });
  if (res.error || res.status !== 0) {
    console.error(
      `[ensure-webpage-deps] npm ${args[0]} --prefix webpage failed.`,
    );
    process.exit(1);
  }
}

const missing = missingDeps();
if (missing.length === 0) process.exit(0);

console.log(`[ensure-webpage-deps] Missing deps:\n  ${missing.join("\n  ")}\n`);
console.log("[ensure-webpage-deps] Installing webpage dependencies...");
runInstall();

const stillMissing = missingDeps();
if (stillMissing.length === 0) process.exit(0);

console.log(
  `[ensure-webpage-deps] Still missing after install:\n  ${stillMissing.join("\n  ")}\n`,
);
console.log("[ensure-webpage-deps] Reinstalling from scratch...");
rmSync(NODE_MODULES, { recursive: true, force: true });
runInstall();

const finalMissing = missingDeps();
if (finalMissing.length > 0) {
  console.error(
    `[ensure-webpage-deps] Dependencies still missing:\n  ${finalMissing.join("\n  ")}\n`,
  );
  process.exit(1);
}
