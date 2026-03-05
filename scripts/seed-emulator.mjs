/**
 * Seed Emulator from Production Firestore (READ-ONLY from production)
 *
 * 1. Reads documents from production Firestore (no writes to production)
 * 2. Cleans up duplicate lowercase fields from Courses_Objectives
 * 3. Writes clean data into the local Firestore emulator
 * 4. Users are managed through the emulator app (not seeded from production)
 *
 * After seeding, you can freely CRUD against the emulator.
 *
 * Usage: GOOGLE_APPLICATION_CREDENTIALS=path/to/key.json node scripts/seed-emulator.mjs
 *   -or- if logged in via `firebase login`: node scripts/seed-emulator.mjs
 *
 * Requires: Firebase emulators running (port 8080 for Firestore)
 */
import admin from 'firebase-admin';
import { existsSync, readdirSync } from 'fs';
import { join } from 'path';

const PROJECT_ID = 'engr49x-kspt';

// ── Auto-detect Firebase credentials ──
const homeDir = process.env.HOME || process.env.USERPROFILE || '';
const configDir = join(homeDir, '.config', 'firebase');

if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
  // Find the ADC file created by `firebase login` and set it for the Admin SDK
  if (existsSync(configDir)) {
    const adcFile = readdirSync(configDir).find(f => f.endsWith('_application_default_credentials.json'));
    if (adcFile) {
      process.env.GOOGLE_APPLICATION_CREDENTIALS = join(configDir, adcFile);
    }
  }
}

if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
  console.error('\n  Not logged in to Firebase.');
  console.error('   Run: firebase login\n');
  process.exit(1);
}

// ── Production app (reads only) ──
const prodApp = admin.initializeApp({ projectId: PROJECT_ID }, 'prod');
const prodDb = admin.firestore(prodApp);

// ── Emulator app (writes only) ──
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
const emuApp = admin.initializeApp({ projectId: PROJECT_ID }, 'emu');
const emuDb = admin.firestore(emuApp);
emuDb.settings({ host: '127.0.0.1:8080', ssl: false });
const emuAuth = admin.auth(emuApp);

const COLLECTIONS = ['Courses_Objectives', 'Client_Mappings', 'Capte_Standards', 'Admin_Uploads', 'audit_log', 'Users'];

// Lowercase junk fields created by the old broken CRUD endpoints
const JUNK_FIELDS = new Set([
  'code', 'name', 'semester', 'year',
  'objective_text', 'objective_number', 'course_id',
  'objectives',   // lowercase doc-ID array from old linkage
  'imported_at',  // standalone objective artifact
]);

function cleanCourseDoc(data) {
  const cleaned = {};
  for (const [key, value] of Object.entries(data)) {
    if (JUNK_FIELDS.has(key)) continue;
    cleaned[key] = value;
  }

  // Normalize Objectives to a proper array of {Description, CAPTEStandards?}
  if (cleaned.Objectives) {
    const objs = Array.isArray(cleaned.Objectives)
      ? cleaned.Objectives
      : Object.values(cleaned.Objectives);
    cleaned.Objectives = objs.map(obj => {
      if (typeof obj === 'string') return { Description: obj };
      const o = {};
      if (obj.Description) o.Description = obj.Description;
      if (obj.CAPTEStandards) o.CAPTEStandards = obj.CAPTEStandards;
      if (obj.BloomsLevel) o.BloomsLevel = obj.BloomsLevel;
      return o;
    });
  }

  return cleaned;
}

async function seedCollection(name) {
  console.log(`\n📥 Reading ${name} from production (read-only)...`);
  const snapshot = await prodDb.collection(name).get();
  console.log(`   Found ${snapshot.size} documents`);
  if (snapshot.empty) return;

  let cleanedCount = 0;
  const BATCH_LIMIT = 400;
  let batch = emuDb.batch();
  let batchCount = 0;

  for (const doc of snapshot.docs) {
    const raw = doc.data();
    let data;

    if (name === 'Courses_Objectives') {
      data = cleanCourseDoc(raw);
      const removed = Object.keys(raw).filter(k => !(k in data));
      if (removed.length > 0) {
        console.log(`   🧹 ${doc.id}: removed [${removed.join(', ')}]`);
        cleanedCount++;
      }
    } else {
      data = raw;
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
  console.log(`   ✅ Wrote ${snapshot.size} docs to emulator` +
    (cleanedCount > 0 ? ` (cleaned ${cleanedCount} docs)` : ''));
}

async function seedAuthFromUsers() {
  console.log('\n👤 Creating Auth emulator users from Users collection...');
  const usersSnap = await emuDb.collection('Users').get();
  if (usersSnap.empty) {
    console.log('   No Users docs found, skipping Auth seed');
    return;
  }

  const usersToImport = [];
  const docsToBackfill = [];

  for (const doc of usersSnap.docs) {
    const data = doc.data();
    if (!data.email) continue;

    const uid = data.uid || `seed-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const displayName = data.email.split('@')[0];

    usersToImport.push({
      uid,
      email: data.email,
      emailVerified: true,
      displayName,
      providerData: [{
        uid: data.email,
        email: data.email,
        providerId: 'google.com',
        displayName,
      }],
      customClaims: { role: data.role || 'viewer' },
    });

    if (!data.uid) {
      docsToBackfill.push({ ref: doc.ref, uid });
    }

    console.log(`   ✅ ${data.email} (${data.role || 'viewer'})`);
  }

  if (usersToImport.length > 0) {
    const result = await emuAuth.importUsers(usersToImport);
    if (result.errors.length > 0) {
      result.errors.forEach(e => console.error(`   ❌ Import error: ${e.error.message}`));
    }

    // Backfill uid on Users docs that were missing it
    for (const { ref, uid } of docsToBackfill) {
      await ref.update({ uid });
    }
  }

  console.log(`   Imported ${usersToImport.length} Auth users (Google provider)`);
}

async function main() {
  console.log('🔥 Seeding emulator from production (production is READ-ONLY)\n');
  console.log('   Project: ' + PROJECT_ID);
  console.log('   Emulator: 127.0.0.1:8080');
  console.log('   Auth Emulator: 127.0.0.1:9099');
  console.log('   Collections: ' + COLLECTIONS.join(', '));

  for (const name of COLLECTIONS) {
    await seedCollection(name);
  }

  // Create Auth users from the seeded Users collection
  await seedAuthFromUsers();

  console.log('\n✅ Emulator seeded. Full CRUD is available against the emulator.');
  console.log('   Firestore UI: http://127.0.0.1:4000/firestore');
  console.log('   Auth UI: http://127.0.0.1:4000/auth');
  console.log('   Production was NOT modified.');
  process.exit(0);
}

main().catch(err => {
  console.error('❌ Error:', err.message);
  process.exit(1);
});
