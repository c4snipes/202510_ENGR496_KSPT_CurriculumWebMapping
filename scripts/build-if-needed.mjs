#!/usr/bin/env node
/**
 * build-if-needed.mjs
 *
 * Cross-platform helper to build the Svelte frontend only when required.
 * - Skips if PW_SKIP_BUILD / BUILD_SKIP / PLAYWRIGHT_SKIP_BUILD is set.
 * - Skips if an existing build is newer than key source files.
 * - Otherwise runs: npm run build --prefix webpage
 */

import { spawnSync } from "node:child_process";
import {
  statSync,
  existsSync,
  readdirSync,
  rmSync,
  readFileSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const WEB = join(ROOT, "webpage");
const BUILD_DIR = join(WEB, "build");
const PORTS_FILE = join(ROOT, "scripts", ".ports.json");
const FUNCTIONS_DEFAULT = 5001;

const SKIP_ENV = ["PW_SKIP_BUILD", "BUILD_SKIP", "PLAYWRIGHT_SKIP_BUILD"];

// Detect skip flags
if (SKIP_ENV.some((key) => process.env[key])) {
  console.log("[build-if-needed] Skip flag set; not running build.");
  process.exit(0);
}

const NODE_MODULES_DIR = join(WEB, "node_modules");
const REQUIRED_MODULE = join(WEB, "node_modules", "util-deprecate", "node.js");

if (!existsSync(REQUIRED_MODULE)) {
  console.log(
    "[build-if-needed] Missing webpage deps; running npm install --prefix webpage ...",
  );
  const install = spawnSync(
    process.platform === "win32" ? "npm.cmd" : "npm",
    ["install", "--prefix", "webpage"],
    { stdio: "inherit", cwd: ROOT },
  );
  if (install.error || install.status !== 0) {
    console.error("[build-if-needed] npm install --prefix webpage failed.");
    process.exit(1);
  }
  if (!existsSync(REQUIRED_MODULE)) {
    console.log(
      "[build-if-needed] Still missing deps; clearing node_modules and reinstalling ...",
    );
    rmSync(NODE_MODULES_DIR, { recursive: true, force: true });
    const reinstall = spawnSync(
      process.platform === "win32" ? "npm.cmd" : "npm",
      ["install", "--prefix", "webpage"],
      { stdio: "inherit", cwd: ROOT },
    );
    if (
      reinstall.error ||
      reinstall.status !== 0 ||
      !existsSync(REQUIRED_MODULE)
    ) {
      console.error(
        "[build-if-needed] Reinstall failed to restore webpage dependencies.",
      );
      process.exit(1);
    }
  }
}

// Utility: get mtime (ms), return 0 if missing
function mtimeSafe(path) {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

// Recursively get latest mtime for a directory
function latestMtimeInDir(dir) {
  let latest = 0;
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        latest = Math.max(latest, latestMtimeInDir(full));
      } else {
        latest = Math.max(latest, mtimeSafe(full));
      }
    }
  } catch {
    return 0;
  }
  return latest;
}

// Determine staleness
const buildMtime = latestMtimeInDir(BUILD_DIR);
const sourceCandidates = [
  join(ROOT, "package-lock.json"),
  join(ROOT, "package.json"),
  join(WEB, "package.json"),
  join(WEB, "svelte.config.js"),
  join(WEB, "vite.config.ts"),
  join(WEB, "tsconfig.json"),
  join(WEB, "src"),
];

const newestSource = Math.max(
  ...sourceCandidates.map((p) =>
    existsSync(p) && statSync(p).isDirectory()
      ? latestMtimeInDir(p)
      : mtimeSafe(p),
  ),
);

const isFresh = buildMtime > 0 && buildMtime >= newestSource;

if (isFresh) {
  console.log("[build-if-needed] Existing build is fresh; skipping build.");
  process.exit(0);
}

// Run build
let functionsPort = FUNCTIONS_DEFAULT;
try {
  const parsed = JSON.parse(readFileSync(PORTS_FILE, "utf8"));
  if (parsed?.functions)
    functionsPort = Number(parsed.functions) || FUNCTIONS_DEFAULT;
} catch {
  // use default
}
const publicApiBase = `http://127.0.0.1:${functionsPort}/engr49x-kspt/us-central1/api`;
console.log(
  `[build-if-needed] Running npm run build --prefix webpage (PUBLIC_API_BASE=${publicApiBase}) ...`,
);
const res = spawnSync(
  process.platform === "win32" ? "npm.cmd" : "npm",
  ["run", "build", "--prefix", "webpage"],
  {
    stdio: "inherit",
    cwd: ROOT,
    env: { ...process.env, PUBLIC_API_BASE: publicApiBase },
  },
);

if (res.error) {
  console.error(
    "[build-if-needed] Build failed:",
    res.error.message || res.error,
  );
  process.exit(1);
}
process.exit(res.status ?? 0);
