#!/usr/bin/env node
/**
 * with-public-api-base.mjs
 *
 * Runs a command with PUBLIC_API_BASE set from scripts/.ports.json.
 *
 * Usage:
 *   node scripts/with-public-api-base.mjs <command> [args...]
 */

import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const PORTS_FILE = join(ROOT, "scripts", ".ports.json");
const FUNCTIONS_DEFAULT = 5001;

const args = process.argv.slice(2);
if (args[0] === "--") args.shift();
if (args.length === 0) {
  console.error(
    "Usage: node scripts/with-public-api-base.mjs <command> [args...]",
  );
  process.exit(1);
}

let functionsPort = FUNCTIONS_DEFAULT;
try {
  const parsed = JSON.parse(readFileSync(PORTS_FILE, "utf8"));
  if (parsed?.functions) {
    functionsPort = Number(parsed.functions) || FUNCTIONS_DEFAULT;
  }
} catch {
  // use default
}

const publicApiBase = `http://127.0.0.1:${functionsPort}/engr49x-kspt/us-central1/api`;

const rawCmd = args[0];
const cmdArgs = args.slice(1);
const isWin = process.platform === "win32";
const hasPathSep = /[\\/]/.test(rawCmd);
const hasExt = /\.[a-zA-Z0-9]+$/.test(rawCmd);
const cmd = isWin && !hasPathSep && !hasExt ? `${rawCmd}.cmd` : rawCmd;

const child = spawn(cmd, cmdArgs, {
  stdio: "inherit",
  env: { ...process.env, PUBLIC_API_BASE: publicApiBase },
});

child.on("exit", (code) => process.exit(code ?? 0));
child.on("error", (err) => {
  console.error("Failed to start command:", err?.message || err);
  process.exit(1);
});
