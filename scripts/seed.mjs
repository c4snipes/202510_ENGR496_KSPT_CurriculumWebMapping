#!/usr/bin/env node
/**
 * Seed Firebase Emulator — modes:
 *
 *   node scripts/seed.mjs ci      Seed with hardcoded test data via REST API (no credentials needed)
 *   node scripts/seed.mjs dev     Seed from production Firestore via Admin SDK (requires firebase login)
 *   node scripts/seed.mjs users   Seed only Users collection from production into emulator
 *
 * All modes read dynamic ports from scripts/.ports.json (written by ports.mjs find).
 */
import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const PROJECT_ID = process.env.PUBLIC_FIREBASE_PROJECT_ID || "engr49x-kspt";

// ── Resolve dynamic ports ──
const PORT_DEFAULTS = { auth: 9099, firestore: 8080, ui: 4000 };
let ports = PORT_DEFAULTS;
try {
  ports = {
    ...PORT_DEFAULTS,
    ...JSON.parse(readFileSync(join(__dirname, ".ports.json"), "utf8")),
  };
} catch {
  /* .ports.json missing — use defaults */
}

// ── Shared: Firestore REST API helpers ──

/** Converts a JS object into Firestore REST API field format */
export function toFirestoreFields(obj) {
  const fields = {};
  for (const [key, value] of Object.entries(obj)) {
    if (typeof value === "string") {
      fields[key] = { stringValue: value };
    } else if (typeof value === "number") {
      fields[key] = Number.isInteger(value)
        ? { integerValue: String(value) }
        : { doubleValue: value };
    } else if (typeof value === "boolean") {
      fields[key] = { booleanValue: value };
    } else if (value === null) {
      fields[key] = { nullValue: null };
    } else if (Array.isArray(value)) {
      fields[key] = {
        arrayValue: {
          values: value.map((v) =>
            typeof v === "string"
              ? { stringValue: v }
              : { stringValue: String(v) },
          ),
        },
      };
    }
  }
  return fields;
}

async function writeDocREST(baseUrl, collection, docId, data) {
  const url = `${baseUrl}/${collection}/${docId}`;
  const res = await fetch(url, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer owner",
    },
    body: JSON.stringify({ fields: toFirestoreFields(data) }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(
      `Failed to write ${collection}/${docId}: ${res.status} ${text}`,
    );
  }
  return res.json();
}

// ═══════════════════════════════════════════════
// CI mode — hardcoded test data via REST API
// ═══════════════════════════════════════════════

const CI_TEST_DATA = {
  Users: [
    {
      docId: "e2e_test_uindy_edu",
      email: "e2e-test@uindy.edu",
      role: "admin",
      status: "active",
      createdAt: new Date().toISOString(),
    },
    {
      docId: "viewer_test_uindy_edu",
      email: "viewer-test@uindy.edu",
      role: "viewer",
      status: "active",
      createdAt: new Date().toISOString(),
    },
  ],
  Capte_Standards: [
    {
      docId: "standard_7d",
      Standard: "7D",
      Description: "The program has an ongoing assessment process.",
      Category: "Institutional Effectiveness",
    },
    {
      docId: "standard_7d1",
      Standard: "7D1",
      Description: "Student achievement of expected outcomes.",
      Category: "Institutional Effectiveness",
    },
  ],
  Courses_Objectives: [
    {
      docId: "PT601_obj1",
      Course_Number: "PT601",
      Course_Name: "Anatomy I",
      Objective: "Identify major anatomical structures",
      Capte_Standard: "7D1",
    },
  ],
  Client_Mappings: [
    {
      docId: "PT601_7D1",
      CourseID: "PT601",
      CourseName: "Anatomy I",
      Objectives: ["Identify major anatomical structures"],
      standards: ["7D1"],
    },
  ],
};

async function seedCI() {
  const emuHost =
    process.env.FIRESTORE_EMULATOR_HOST || `127.0.0.1:${ports.firestore}`;
  const baseUrl = `http://${emuHost}/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

  console.log(`Seeding Firestore emulator at ${emuHost}...`);
  console.log(`Project: ${PROJECT_ID}\n`);

  let total = 0;
  for (const [collection, docs] of Object.entries(CI_TEST_DATA)) {
    for (const doc of docs) {
      const { docId, ...data } = doc;
      await writeDocREST(baseUrl, collection, docId, data);
      console.log(`  ${collection}/${docId}`);
      total++;
    }
  }

  console.log(`\nSeeded ${total} documents.`);
}

// ═══════════════════════════════════════════════
// Dev mode — sync from production Firestore
// ═══════════════════════════════════════════════

const COLLECTIONS = [
  "Courses_Objectives",
  "Client_Mappings",
  "Capte_Standards",
  "Capte_Standards_Sets",
  "Client_Mappings_Syllaby",
  "AI_Mappings_Syllaby_Approval",
  "Admin_Uploads",
  "audit_log",
  "Users",
  "AI_Mappings",
];

const JUNK_FIELDS = new Set([
  "code",
  "name",
  "semester",
  "year",
  "objective_text",
  "objective_number",
  "course_id",
  "objectives",
  "imported_at",
]);

function cleanCourseDoc(data) {
  const cleaned = {};
  for (const [key, value] of Object.entries(data)) {
    if (JUNK_FIELDS.has(key)) continue;
    cleaned[key] = value;
  }
  if (cleaned.Objectives) {
    const objs = Array.isArray(cleaned.Objectives)
      ? cleaned.Objectives
      : Object.values(cleaned.Objectives);
    cleaned.Objectives = objs.map((obj) => {
      if (typeof obj === "string") return { Description: obj };
      const o = {};
      if (obj.Description) o.Description = obj.Description;
      if (obj.CAPTEStandards) o.CAPTEStandards = obj.CAPTEStandards;
      if (obj.BloomsLevel) o.BloomsLevel = obj.BloomsLevel;
      return o;
    });
  }
  return cleaned;
}

async function seedDev() {
  const { existsSync, readdirSync } = await import("fs");
  const { createRequire } = await import("module");
  const require = createRequire(join(ROOT, "functions", "package.json"));
  const admin = require("firebase-admin");

  // Auto-detect Firebase credentials
  const homeDir = process.env.HOME || process.env.USERPROFILE || "";
  const configDir = join(homeDir, ".config", "firebase");

  if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    if (existsSync(configDir)) {
      const adcFile = readdirSync(configDir).find((f) =>
        f.endsWith("_application_default_credentials.json"),
      );
      if (adcFile)
        process.env.GOOGLE_APPLICATION_CREDENTIALS = join(configDir, adcFile);
    }
  }

  if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    console.error("\n  Not logged in to Firebase.");
    console.error("   Run: firebase login\n");
    process.exit(1);
  }

  // Production app (reads only)
  const prodApp = admin.initializeApp({ projectId: PROJECT_ID }, "prod");
  const prodDb = admin.firestore(prodApp);

  // Emulator app (writes only)
  process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${ports.firestore}`;
  process.env.FIREBASE_AUTH_EMULATOR_HOST = `127.0.0.1:${ports.auth}`;
  const emuApp = admin.initializeApp({ projectId: PROJECT_ID }, "emu");
  const emuDb = admin.firestore(emuApp);
  const emuAuth = admin.auth(emuApp);

  // Wait for Firestore emulator to accept requests (port open != ready)
  console.log("  Waiting for Firestore emulator to be ready...");
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      await emuDb.collection("healthcheck").doc("ping").set({ ts: Date.now() });
      await emuDb.collection("healthcheck").doc("ping").delete();
      console.log("  Firestore emulator ready.\n");
      break;
    } catch (err) {
      if (attempt === 29)
        throw new Error(
          `Firestore emulator not ready after 30 attempts: ${err.message}`,
        );
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  console.log("Seeding emulator from production (production is READ-ONLY)\n");
  console.log(`   Project: ${PROJECT_ID}`);
  console.log(`   Emulator: 127.0.0.1:${ports.firestore}`);
  console.log(`   Auth: 127.0.0.1:${ports.auth}`);
  console.log(`   Collections: ${COLLECTIONS.join(", ")}`);

  // Seed each collection
  for (const name of COLLECTIONS) {
    console.log(`\n  Reading ${name} from production...`);
    const snapshot = await prodDb.collection(name).get();
    console.log(`   Found ${snapshot.size} documents`);
    if (snapshot.empty) continue;

    let cleanedCount = 0;
    const BATCH_LIMIT = 400;
    let batch = emuDb.batch();
    let batchCount = 0;

    for (const doc of snapshot.docs) {
      const raw = doc.data();
      let data = name === "Courses_Objectives" ? cleanCourseDoc(raw) : raw;

      if (name === "Courses_Objectives") {
        const removed = Object.keys(raw).filter((k) => !(k in data));
        if (removed.length > 0) cleanedCount++;
      }

      batch.set(emuDb.collection(name).doc(doc.id), data);
      batchCount++;

      if (batchCount >= BATCH_LIMIT) {
        await batch.commit();
        batch = emuDb.batch();
        batchCount = 0;
      }
    }

    if (batchCount > 0) await batch.commit();
    console.log(
      `   Wrote ${snapshot.size} docs` +
        (cleanedCount > 0 ? ` (cleaned ${cleanedCount})` : ""),
    );
  }

  // Create Auth users from Users collection
  console.log("\n  Creating Auth emulator users...");
  const usersSnap = await emuDb.collection("Users").get();
  if (!usersSnap.empty) {
    const usersToImport = [];
    const docsToBackfill = [];

    for (const doc of usersSnap.docs) {
      const data = doc.data();
      if (!data.email) continue;
      const uid =
        data.uid ||
        `seed-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const displayName = data.email.split("@")[0];
      usersToImport.push({
        uid,
        email: data.email,
        emailVerified: true,
        displayName,
        providerData: [
          {
            uid: data.email,
            email: data.email,
            providerId: "google.com",
            displayName,
          },
        ],
        customClaims: { role: data.role || "viewer" },
      });
      if (!data.uid) docsToBackfill.push({ ref: doc.ref, uid });
      console.log(`   ${data.email} (${data.role || "viewer"})`);
    }

    if (usersToImport.length > 0) {
      const result = await emuAuth.importUsers(usersToImport);
      if (result.errors.length > 0) {
        result.errors.forEach((e) =>
          console.error(`   Import error: ${e.error.message}`),
        );
      }
      for (const { ref, uid } of docsToBackfill) await ref.update({ uid });
    }
    console.log(`   Imported ${usersToImport.length} Auth users`);
  }

  console.log("\nEmulator seeded. Production was NOT modified.");
  console.log(`   Firestore UI: http://127.0.0.1:${ports.ui}/firestore`);
  console.log(`   Auth UI: http://127.0.0.1:${ports.ui}/auth`);
  process.exit(0);
}

// ── Users-only seeding (production -> emulator Users collection) ──

async function seedUsers() {
  const { existsSync, readdirSync } = await import("fs");
  const { createRequire } = await import("module");
  const require = createRequire(join(ROOT, "functions", "package.json"));
  const admin = require("firebase-admin");

  const homeDir = process.env.HOME || process.env.USERPROFILE || "";
  const configDir = join(homeDir, ".config", "firebase");

  if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    const adcFile = existsSync(configDir)
      ? readdirSync(configDir).find((f) =>
          f.endsWith("_application_default_credentials.json"),
        )
      : null;
    if (adcFile) {
      process.env.GOOGLE_APPLICATION_CREDENTIALS = join(configDir, adcFile);
    }
  }

  if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    console.error("\n  Not logged in to Firebase.");
    console.error("   Run: firebase login\n");
    process.exit(1);
  }

  const prodApp = admin.initializeApp({ projectId: PROJECT_ID }, "prod-users");
  const prodDb = admin.firestore(prodApp);

  process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${ports.firestore}`;
  const emuApp = admin.initializeApp({ projectId: PROJECT_ID }, "emu-users");
  const emuDb = admin.firestore(emuApp);

  console.log("📥 Reading Users collection from production...");
  const snapshot = await prodDb.collection("Users").get();
  console.log(`   Found ${snapshot.size} users in production\n`);

  if (snapshot.empty) {
    console.log("   No users found. Nothing to seed.");
    return;
  }

  const batch = emuDb.batch();

  for (const doc of snapshot.docs) {
    const data = doc.data();
    const docId = data.email
      ? data.email.toLowerCase().replace(/[^a-z0-9]/g, "_")
      : doc.id;

    batch.set(emuDb.collection("Users").doc(docId), {
      email: data.email || null,
      uid: data.uid || null,
      role: data.role || "viewer",
      status: data.status || "active",
      createdAt: data.createdAt || new Date().toISOString(),
    });

    console.log(
      `   Seeded: ${data.email || doc.id} (${data.role || "viewer"})`,
    );
  }

  await batch.commit();
  console.log(`\n✅ Seeded ${snapshot.size} users into emulator.`);
  console.log("   Production was NOT modified.");
}

// ── CLI dispatch ──

const mode = process.argv[2];

switch (mode) {
  case "ci":
    seedCI().catch((e) => {
      console.error("Error:", e.message);
      process.exit(1);
    });
    break;
  case "dev":
    seedDev().catch((e) => {
      console.error("Error:", e.message);
      process.exit(1);
    });
    break;
  case "users":
    seedUsers().catch((e) => {
      console.error("Error:", e.message);
      process.exit(1);
    });
    break;
  default:
    console.error("Usage:");
    console.error(
      "  node scripts/seed.mjs ci      Seed with test data (no credentials)",
    );
    console.error(
      "  node scripts/seed.mjs dev     Seed from production (requires firebase login)",
    );
    console.error(
      "  node scripts/seed.mjs users   Seed Users collection from production (requires firebase login)",
    );
    process.exit(1);
}
