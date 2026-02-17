import { Firestore } from "@google-cloud/firestore";

const projectId = process.env.PUBLIC_FIREBASE_PROJECT_ID || "engr49x-kspt";

// This MUST point at the emulator
const host = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";

process.env.FIRESTORE_EMULATOR_HOST = host;

const db = new Firestore({ projectId });

async function upsertUser(email, role) {
  const emailLower = email.toLowerCase();

  // Uses deterministic doc id so seeding is repeatable
  const docId = emailLower.replace(/[^a-z0-9]/g, "_");
  await db.collection("Users").doc(docId).set(
    {
      email: emailLower,
      role, // "admin" or "viewer"
      updatedAt: new Date().toISOString(),
    },
    { merge: true }
  );

  console.log("Seeded Users/", docId, emailLower, role);
}

async function main() {
  console.log("Seeding Firestore emulator at:", host);
  console.log("Project:", projectId);

  // Add whoever should be allowed into the app:
  await upsertUser("portert@uindy.edu", "admin");
  await upsertUser("snipesc@uindy.edu", "admin");
  await upsertUser("lkim@uindy.edu", "admin");
  await upsertUser("daltonam@uindy.edu", "admin");

  // Example viewer
  // await upsertUser("someone@uindy.edu", "viewer");

  console.log("Done.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
