#!/usr/bin/env node
/**
 * Thin wrapper: reuse start-e2e-server.mjs wait logic. (Deprecated: use start-e2e-server.mjs --wait-only directly.)
 * Usage: node scripts/wait-for-emulators.mjs [--wait=svc1,svc2]
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const startE2E = join(__dirname, "start-e2e-server.mjs");

const args = process.argv.slice(2);
const waitArg =
  args.find((a) => a.startsWith("--wait=")) ||
  "--wait=firestore,auth,functions";

const child = spawn(process.execPath, [startE2E, "--wait-only", waitArg], {
  stdio: "inherit",
});

child.on("exit", (code) => process.exit(code ?? 0));
child.on("error", (err) => {
  console.error(err?.message || err);
  process.exit(1);
});
