/**
 * Seed Firestore Emulator Users from Production
 *
 * Reads the Users collection from production Firestore and writes
 * those documents into the local emulator so roles stay in sync.
 *
 * Usage: GOOGLE_APPLICATION_CREDENTIALS=path/to/key.json node scripts/seed-firestore-emulator.mjs
 *   -or- if logged in via `firebase login`: node scripts/seed-firestore-emulator.mjs
 */
import admin from "firebase-admin";
import { existsSync, readdirSync } from "fs";
import { join } from "path";

const PROJECT_ID = process.env.PUBLIC_FIREBASE_PROJECT_ID || "engr49x-kspt";
const EMU_HOST = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";

// ── Auto-detect Firebase credentials ──
const homeDir = process.env.HOME || process.env.USERPROFILE || "";
const configDir = join(homeDir, ".config", "firebase");

if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
  if (existsSync(configDir)) {
    const adcFile = readdirSync(configDir).find((f) =>
      f.endsWith("_application_default_credentials.json"),
    );
    if (adcFile) {
      process.env.GOOGLE_APPLICATION_CREDENTIALS = join(configDir, adcFile);
    }
  }
}

if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
  console.error("\n  Not logged in to Firebase.");
  console.error("   Run: firebase login\n");
  process.exit(1);
}

// ── Production app (reads only) ──
const prodApp = admin.initializeApp({ projectId: PROJECT_ID }, "prod-users");
const prodDb = admin.firestore(prodApp);

// ── Emulator app (writes only) ──
const emuApp = admin.initializeApp({ projectId: PROJECT_ID }, "emu-users");
const emuDb = admin.firestore(emuApp);
emuDb.settings({ host: EMU_HOST, ssl: false });

async function main() {
  console.log("📥 Reading Users collection from production...");
  console.log("   Project:", PROJECT_ID);
  console.log("   Emulator:", EMU_HOST);

  const snapshot = await prodDb.collection("Users").get();
  console.log(`   Found ${snapshot.size} users in production\n`);

  if (snapshot.empty) {
    console.log("   No users found. Nothing to seed.");
    process.exit(0);
  }

  const batch = emuDb.batch();

  for (const doc of snapshot.docs) {
    const data = doc.data();
    // Use deterministic doc ID based on email for repeatability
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
  process.exit(0);
}

main().catch((e) => {
  console.error("❌ Error:", e.message);
  process.exit(1);
});
