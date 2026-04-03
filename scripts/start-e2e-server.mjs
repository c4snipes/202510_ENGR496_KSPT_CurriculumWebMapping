#!/usr/bin/env node
/**
 * Start a static server for E2E and optionally wait for emulators first.
 *
 * - Reads scripts/.ports.json (written by ports.mjs find) to locate the Functions port.
 * - Sets PUBLIC_API_BASE accordingly so the frontend hits the right emulator endpoint.
 * - Can wait for emulators (firestore, auth, functions) before serving.
 * - With --wait-only, just waits and exits.
 *
 * Usage:
 *   node ../scripts/start-e2e-server.mjs               # wait + serve
 *   node ../scripts/start-e2e-server.mjs --wait-only   # wait and exit
 *   node ../scripts/start-e2e-server.mjs --wait=auth,functions   # custom wait set
 */

import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const PORTS_FILE = join(__dirname, ".ports.json");
const PORTS_SCRIPT = join(__dirname, "ports.mjs");
const BUILD_DIR = join(ROOT, "webpage", "build");
const FUNCTIONS_DEFAULT = 5001;
const WEB_PORT = 4173;
const DEFAULT_SERVICES = ["firestore", "auth", "functions"];
const WAIT_TIMEOUT = Number(process.env.WAIT_TIMEOUT || 90) || 90;

const args = process.argv.slice(2);
const waitOnly = args.includes("--wait-only");
const waitArg = args.find((a) => a.startsWith("--wait="));
const waitTargets = waitArg
  ? waitArg.replace("--wait=", "").split(",").filter(Boolean)
  : DEFAULT_SERVICES;
const shouldWait =
  waitOnly || !!waitArg || process.env.EMULATORS_RUNNING === "1";

function waitFor(service) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [PORTS_SCRIPT, "wait", service, String(WAIT_TIMEOUT), service],
      {
        stdio: "inherit",
      },
    );
    child.on("exit", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`wait ${service} failed (${code})`)),
    );
    child.on("error", reject);
  });
}

async function waitAll() {
  for (const svc of waitTargets) {
    await waitFor(svc);
  }
}

// Resolve Functions port from .ports.json (fallback to default)
let functionsPort = FUNCTIONS_DEFAULT;
try {
  const parsed = JSON.parse(readFileSync(PORTS_FILE, "utf8"));
  if (parsed?.functions)
    functionsPort = Number(parsed.functions) || FUNCTIONS_DEFAULT;
} catch {
  // use default
}

// Prepare env with dynamic PUBLIC_API_BASE
const env = {
  ...process.env,
  PUBLIC_API_BASE: `http://127.0.0.1:${functionsPort}/engr49x-kspt/us-central1/api`,
};

if (shouldWait) {
  await waitAll();
  if (waitOnly) process.exit(0);
}

console.log(`Serving build from ${BUILD_DIR}`);
console.log(`Using PUBLIC_API_BASE=${env.PUBLIC_API_BASE}`);
console.log(`Listening on http://localhost:${WEB_PORT}\n`);

const serveCmd = process.platform === "win32" ? "npx.cmd" : "npx";
const child = spawn(
  serveCmd,
  ["serve", BUILD_DIR, "-l", String(WEB_PORT), "--single"],
  { stdio: "inherit", env },
);

child.on("exit", (code) => process.exit(code ?? 0));
child.on("error", (err) => {
  console.error("Failed to start static server:", err?.message || err);
  process.exit(1);
});
