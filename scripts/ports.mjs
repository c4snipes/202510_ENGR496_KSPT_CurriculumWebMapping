#!/usr/bin/env node
/**
 * Port utilities for Firebase emulators.
 *
 * Usage:
 *   node scripts/ports.mjs find              Find open ports, write firebase-dev.json + .ports.json
 *   node scripts/ports.mjs wait <service|port> <timeout_seconds> [label]   Wait for a port to open
 *
 * Services: ui, auth, firestore, functions, hosting, hub, logging, eventarc, tasks
 */
import net from "net";
import { readFileSync, writeFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const PORTS_FILE = join(__dirname, ".ports.json");

const DEFAULTS = {
  ui: 4000,
  auth: 9099,
  firestore: 8080,
  functions: 5001,
  hosting: 5000,
  hub: 4400,
  logging: 4500,
  eventarc: 9299,
  tasks: 9499,
};

// ── Shared utilities ──

const BIND_HOST =
  process.env.CODESPACES || process.env.GITPOD_WORKSPACE_ID
    ? "0.0.0.0"
    : "127.0.0.1";
const PROBE_HOST = "127.0.0.1";

/** Check if a port is free by attempting to connect — if connection refused, port is free */
function isPortFree(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host: PROBE_HOST });
    socket.setTimeout(500);
    socket.on("connect", () => {
      socket.destroy();
      resolve(false);
    }); // something is listening
    socket.on("error", () => {
      socket.destroy();
      resolve(true);
    }); // refused = free
    socket.on("timeout", () => {
      socket.destroy();
      resolve(true);
    }); // no response = free
  });
}

function readPorts() {
  try {
    return { ...DEFAULTS, ...JSON.parse(readFileSync(PORTS_FILE, "utf8")) };
  } catch {
    return { ...DEFAULTS };
  }
}

function resolvePort(arg) {
  if (/^\d+$/.test(arg)) return Number(arg);
  const ports = readPorts();
  if (ports[arg]) return ports[arg];
  console.error(`Unknown service or port: ${arg}`);
  process.exit(1);
}

// ── find: resolve open ports for all emulators ──

async function cmdFind() {
  console.log("Checking emulator ports...\n");

  const resolved = {};
  const usedPorts = new Set();
  let changed = false;

  for (const [service, defaultPort] of Object.entries(DEFAULTS)) {
    const free = (await isPortFree(defaultPort)) && !usedPorts.has(defaultPort);
    if (free) {
      resolved[service] = defaultPort;
      usedPorts.add(defaultPort);
      console.log(`  ✓ ${service}: ${defaultPort} (available)`);
    } else {
      let newPort = defaultPort + 1;
      while (usedPorts.has(newPort) || !(await isPortFree(newPort))) {
        newPort++;
        if (newPort > defaultPort + 50)
          throw new Error(`No open port found for ${service}`);
      }
      resolved[service] = newPort;
      usedPorts.add(newPort);
      changed = true;
      console.log(
        `  ! ${service}: ${defaultPort} occupied -> using ${newPort}`,
      );
    }
  }

  // Codespaces/containers need 0.0.0.0 so port forwarding works
  const isCodespaces =
    !!process.env.CODESPACES || !!process.env.GITPOD_WORKSPACE_ID;
  const host = isCodespaces ? "0.0.0.0" : undefined;
  if (isCodespaces)
    console.log("\n  Codespaces detected — binding emulators to 0.0.0.0");

  // Write firebase-dev.json with resolved ports
  const firebaseConfig = JSON.parse(
    readFileSync(join(ROOT, "firebase.json"), "utf8"),
  );
  const emuEntry = (port) => (host ? { host, port } : { port });
  firebaseConfig.emulators = {
    ...firebaseConfig.emulators,
    ui: {
      ...firebaseConfig.emulators?.ui,
      enabled: true,
      ...emuEntry(resolved.ui),
    },
    auth: emuEntry(resolved.auth),
    firestore: emuEntry(resolved.firestore),
    functions: emuEntry(resolved.functions),
    hosting: {
      ...firebaseConfig.emulators?.hosting,
      ...emuEntry(resolved.hosting),
    },
    hub: emuEntry(resolved.hub),
    logging: emuEntry(resolved.logging),
    eventarc: emuEntry(resolved.eventarc),
    tasks: emuEntry(resolved.tasks),
  };
  writeFileSync(
    join(ROOT, "firebase-dev.json"),
    JSON.stringify(firebaseConfig, null, 2),
  );

  // Write .ports.json for wait and seed scripts
  writeFileSync(PORTS_FILE, JSON.stringify(resolved, null, 2));

  if (changed) {
    console.log(
      "\nWrote firebase-dev.json and .ports.json with resolved ports",
    );
  } else {
    console.log("\nAll default ports available");
  }
}

// ── wait: poll until a port is open ──

function cmdWait(portArg, timeoutSec, label) {
  if (!portArg) {
    console.error("Usage: ports.mjs wait <port|service> <timeout> [label]");
    process.exit(1);
  }

  const port = resolvePort(portArg);
  const name = label || (DEFAULTS[portArg] ? portArg : `port ${port}`);
  const deadline = Date.now() + (Number(timeoutSec) || 30) * 1000;

  function check() {
    if (Date.now() > deadline) {
      console.error(`Timed out waiting for ${name} on port ${port}`);
      process.exit(1);
    }
    const socket = net.createConnection(port, PROBE_HOST);
    socket.on("connect", () => {
      socket.destroy();
      console.log(`${name} ready on port ${port}`);
      process.exit(0);
    });
    socket.on("error", () => {
      socket.destroy();
      setTimeout(check, 500);
    });
  }

  check();
}

// ── CLI dispatch ──

const [cmd, ...args] = process.argv.slice(2);

switch (cmd) {
  case "find":
    cmdFind().catch((err) => {
      console.error("Port resolution failed:", err.message);
      process.exit(1);
    });
    break;
  case "wait":
    cmdWait(args[0], args[1], args[2]);
    break;
  default:
    console.error("Usage:");
    console.error("  node scripts/ports.mjs find");
    console.error(
      "  node scripts/ports.mjs wait <service|port> <timeout> [label]",
    );
    process.exit(1);
}
