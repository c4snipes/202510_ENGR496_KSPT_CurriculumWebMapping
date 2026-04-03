#!/usr/bin/env node
/**
 * KSPT Doctor — diagnoses common environment issues.
 *
 * Usage:
 *   node scripts/doctor.js          Full diagnostic (npm run doctor)
 *   node scripts/doctor.js --quick  Fast check — Firebase CLI only (used by predev)
 *
 * Only runs hardcoded commands (no user input).
 */

const { execFileSync } = require("child_process");
const { existsSync, readFileSync } = require("fs");
const { join } = require("path");

const root = join(__dirname, "..");
const quick = process.argv.includes("--quick");
let issues = 0;

function check(label, fn) {
  try {
    const result = fn();
    console.log(`  ✓ ${label}: ${result}`);
  } catch (err) {
    console.error(`  ✗ ${label}: ${err.message || "not found"}`);
    issues++;
  }
}

function checkCommand(name, cmd, args, errorHint) {
  check(name, () => {
    try {
      const result = require("child_process").spawnSync(cmd, args, {
        encoding: "utf8",
      });
      // Some tools (java -version) write to stderr instead of stdout
      const out = (result.stdout || "").trim() || (result.stderr || "").trim();
      if (result.status === 0 || out) return out.split("\n")[0] || "found";
      throw new Error(errorHint || "not found");
    } catch (err) {
      if (err.message === (errorHint || "not found")) throw err;
      throw new Error(errorHint || "not found");
    }
  });
}

// ── Quick mode: just check Firebase CLI and exit ──
if (quick) {
  console.log("Pre-dev checks:");
  checkCommand(
    "Firebase CLI",
    "firebase",
    ["--version"],
    "not installed — run: npm install -g firebase-tools",
  );
  if (issues > 0) {
    console.error("\nRun `npm run setup` to install missing dependencies.");
    process.exit(1);
  }
  console.log("");
  process.exit(0);
}

// ── Full diagnostic ──
console.log("\nKSPT Doctor\n");

// Runtime
console.log("Runtime:");
checkCommand("Node.js", "node", ["--version"]);
checkCommand("npm", "npm", ["--version"]);
checkCommand(
  "Firebase CLI",
  "firebase",
  ["--version"],
  "not installed — run: npm install -g firebase-tools",
);
checkCommand(
  "Java (for emulators)",
  "java",
  ["-version"],
  "not installed — emulators need Java 17+",
);

// Dependencies
console.log("\nDependencies:");
const moduleDirs = [
  { dir: "node_modules", fix: "npm install" },
  { dir: "webpage/node_modules", fix: "npm install --prefix webpage" },
  { dir: "functions/node_modules", fix: "npm install --prefix functions" },
];
for (const { dir, fix } of moduleDirs) {
  check(dir, () => {
    if (!existsSync(join(root, dir))) throw new Error(`missing — run: ${fix}`);
    return "installed";
  });
}

// Config files
console.log("\nConfiguration:");
const configs = ["firebase.json", ".firebaserc", "webpage/svelte.config.js"];
for (const file of configs) {
  check(file, () => {
    if (!existsSync(join(root, file))) throw new Error("missing");
    return "exists";
  });
}

// Emulator ports — read dynamic ports if available, fall back to defaults
console.log("\nEmulator ports (check if free):");
let resolvedPorts = {
  ui: 4000,
  auth: 9099,
  firestore: 8080,
  functions: 5001,
  hosting: 5000,
};
try {
  const portsFile = join(root, "scripts", ".ports.json");
  if (existsSync(portsFile)) {
    resolvedPorts = {
      ...resolvedPorts,
      ...JSON.parse(readFileSync(portsFile, "utf8")),
    };
  }
} catch {
  /* use defaults */
}
const ports = [
  { port: resolvedPorts.ui, name: "Emulator UI" },
  { port: resolvedPorts.auth, name: "Auth" },
  { port: resolvedPorts.firestore, name: "Firestore" },
  { port: resolvedPorts.functions, name: "Functions" },
  { port: resolvedPorts.hosting, name: "Hosting" },
  { port: 5173, name: "Vite dev server" },
];
const net = require("net");
function checkPort(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host: "127.0.0.1" });
    socket.setTimeout(500);
    socket.on("connect", () => {
      socket.destroy();
      resolve(false);
    });
    socket.on("error", () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("timeout", () => {
      socket.destroy();
      resolve(true);
    });
  });
}

(async () => {
  for (const { port, name } of ports) {
    const free = await checkPort(port);
    if (free) {
      console.log(`  ✓ ${name} (:${port}): free`);
    } else {
      console.error(`  ✗ ${name} (:${port}): port is in use`);
      issues++;
    }
  }

  console.log(
    `\n${issues === 0 ? "No issues found." : `${issues} issue(s) found.`}\n`,
  );
  if (issues > 0) process.exit(1);
})();
