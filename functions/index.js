import * as functions from "firebase-functions/v1";

// ============================================================================
// FULLY LAZY ARCHITECTURE
// ONLY firebase-functions/v1 loads at module scope (required for export defs).
// express, cors, firebase-admin, and ALL route registration happen lazily
// on first request — keeping module init under Firebase deploy's 10s timeout.
// ============================================================================

// ---------------------------------------------------------------------------
// Lazy firebase-admin (heaviest dep — gRPC native bindings)
// ---------------------------------------------------------------------------
let _admin;
async function getAdmin() {
  if (!_admin) {
    const mod = await import("firebase-admin");
    _admin = mod.default;
    if (!_admin.apps.length) _admin.initializeApp();
  }
  return _admin;
}

let _db;
async function getDb() {
  const adm = await getAdmin();
  if (!_db) _db = adm.firestore();
  return _db;
}

async function serverTimestamp() {
  const adm = await getAdmin();
  return adm.firestore.FieldValue.serverTimestamp();
}
async function fieldDelete() {
  const adm = await getAdmin();
  return adm.firestore.FieldValue.delete();
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function toArray(val) {
  if (Array.isArray(val)) return val;
  if (val && typeof val === "object") return Object.values(val);
  return [];
}

// ---------------------------------------------------------------------------
// Lazy auth.js
// ---------------------------------------------------------------------------
let _authMod;
async function loadAuth() {
  await getAdmin();
  if (!_authMod) _authMod = await import("./middleware/auth.js");
  return _authMod;
}

const verifyToken = async (req, res, next) => {
  const mod = await loadAuth();
  return mod.verifyToken(req, res, next);
};

function requireRole(...roles) {
  return async (req, res, next) => {
    const mod = await loadAuth();
    return mod.requireRole(...roles)(req, res, next);
  };
}

function auditLog(action, collection) {
  return async (req, res, next) => {
    const mod = await loadAuth();
    return mod.auditLog(action, collection)(req, res, next);
  };
}

const ADMIN_ALLOWLIST = [
  "portert@uindy.edu",
  "snipesc@uindy.edu",
  "lkim@uindy.edu",
  "daltonam@uindy.edu",
];
function isAllowlistedAdmin(email) {
  if (!email) return false;
  return ADMIN_ALLOWLIST.includes(email.toLowerCase());
}

// ---------------------------------------------------------------------------
// Lazy rateLimiter.js
// ---------------------------------------------------------------------------
let _rateLimiterMod;
async function loadRateLimiter() {
  if (!_rateLimiterMod)
    _rateLimiterMod = await import("./middleware/rateLimiter.js");
  return _rateLimiterMod;
}
const apiRateLimit = async (req, res, next) => {
  const mod = await loadRateLimiter();
  await mod.apiRateLimit(req, res, next);
};
const strictRateLimit = async (req, res, next) => {
  const mod = await loadRateLimiter();
  await mod.strictRateLimit(req, res, next);
};

// ---------------------------------------------------------------------------
// Lazy validation.js
// ---------------------------------------------------------------------------
let _validationMod;
async function loadValidation() {
  if (!_validationMod)
    _validationMod = await import("./middleware/validation.js");
  return _validationMod;
}
function validateRequest(schemaName) {
  return async (req, res, next) => {
    const mod = await loadValidation();
    const schemaGetter = mod[schemaName];
    const schema = await schemaGetter();
    await mod.validateRequest(schema)(req, res, next);
  };
}

// ---------------------------------------------------------------------------
// Lazy GenAI
// ---------------------------------------------------------------------------
let _genAI;
async function getGenAI() {
  if (!_genAI) {
    const { GoogleGenerativeAI } = await import("@google/generative-ai");
    _genAI = new GoogleGenerativeAI(functions.config().gemini.key);
  }
  return _genAI;
}

// ---------------------------------------------------------------------------
// TTL Cache (pure JS, no deps)
// ---------------------------------------------------------------------------
function createTTLCache(ttlMs) {
  const map = new Map();
  return {
    get(key) {
      const entry = map.get(key);
      if (!entry) return null;
      if (Date.now() > entry.expiresAt) { map.delete(key); return null; }
      return entry.value;
    },
    set(key, value) { map.set(key, { value, expiresAt: Date.now() + ttlMs }); },
    delete(key) { map.delete(key); },
    clear() { map.clear(); },
  };
}
const standardCache = createTTLCache(10 * 60 * 1000);

// ============================================================================
// LAZY EXPRESS APP — built on first request, NOT at module load
// ============================================================================
let _app;
async function getApp() {
  if (_app) return _app;

  const [{ default: express }, { default: cors }] = await Promise.all([
    import("express"),
    import("cors"),
  ]);

  const app = express();
  app.use(cors({ origin: true }));
  app.use(express.json());
  app.use("/", apiRateLimit);

  // ===========================================================
  // GET ENDPOINTS — collection names match Firestore exactly
  // ===========================================================

  app.get("/Courses_Objectives", async (req, res) => {
    try {
      const db = await getDb();
      const snapshot = await db.collection("Courses_Objectives").get();
      const data = snapshot.docs.map((doc) => {
        const d = doc.data();
        return { id: doc.id, ...d, Objectives: toArray(d.Objectives) };
      });
      res.json(data);
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  app.get("/Capte_Standards", async (req, res) => {
    try {
      const cachedAll = standardCache.get("__all__");
      if (cachedAll) return res.json(cachedAll);
      const db = await getDb();
      const snapshot = await db.collection("Capte_Standards").get();
      const data = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
      standardCache.set("__all__", data);
      res.json(data);
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  app.get("/Client_Mappings", async (req, res) => {
    try {
      const db = await getDb();
      const snapshot = await db.collection("Client_Mappings").get();
      const data = snapshot.docs.map((doc) => {
        const d = doc.data();
        return { id: doc.id, ...d, Objectives: toArray(d.Objectives) };
      });
      res.json(data);
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // ===========================================================
  // COURSE CRUD (Courses_Objectives)
  // Fields: CourseID, CourseName, Timeline, Objectives, importedAt
  // ===========================================================

  app.post("/Courses_Objectives", strictRateLimit, verifyToken, requireRole("admin"),
    auditLog("create", "Courses_Objectives"), async (req, res) => {
      try {
        const { CourseID, CourseName, Timeline, Objectives } = req.body;
        if (!CourseID || !CourseName) {
          return res.status(400).json({ error: "Validation error", message: "CourseID and CourseName are required" });
        }
        const db = await getDb();
        const courseData = {
          CourseID, CourseName,
          Timeline: Timeline || null,
          Objectives: Objectives || {},
          importedAt: await serverTimestamp(),
        };
        const docRef = await db.collection("Courses_Objectives").add(courseData);
        console.log(`Course created by ${req.user.email}: ${CourseID} - ${CourseName}`);
        res.status(201).json({ success: true, message: "Course created successfully", course: { id: docRef.id, ...courseData } });
      } catch (err) { console.error("Error creating course:", err); res.status(500).json({ error: err.message }); }
    });

  app.put("/Courses_Objectives/:id", strictRateLimit, verifyToken, requireRole("admin"),
    auditLog("update", "Courses_Objectives"), async (req, res) => {
      try {
        const { id } = req.params;
        const { CourseID, CourseName, Timeline, Objectives } = req.body;
        const db = await getDb();
        const docRef = db.collection("Courses_Objectives").doc(id);
        const doc = await docRef.get();
        if (!doc.exists) return res.status(404).json({ error: "Not found", message: "Course not found" });
        const updateData = {};
        if (CourseID !== undefined) updateData.CourseID = CourseID;
        if (CourseName !== undefined) updateData.CourseName = CourseName;
        if (Timeline !== undefined) updateData.Timeline = Timeline;
        if (Objectives !== undefined) updateData.Objectives = Objectives;
        await docRef.update(updateData);
        console.log(`Course updated by ${req.user.email}: ${id}`);
        res.json({ success: true, message: "Course updated successfully", course: { id, ...doc.data(), ...updateData } });
      } catch (err) { console.error("Error updating course:", err); res.status(500).json({ error: err.message }); }
    });

  app.delete("/Courses_Objectives/:id", strictRateLimit, verifyToken, requireRole("admin"),
    auditLog("delete", "Courses_Objectives"), async (req, res) => {
      try {
        const { id } = req.params;
        const db = await getDb();
        const docRef = db.collection("Courses_Objectives").doc(id);
        const doc = await docRef.get();
        if (!doc.exists) return res.status(404).json({ error: "Not found", message: "Course not found" });
        const courseData = doc.data();
        await docRef.delete();
        console.log(`Course deleted by ${req.user.email}: ${id} (${courseData.CourseID})`);
        res.json({ success: true, message: `Course "${courseData.CourseID} - ${courseData.CourseName}" deleted successfully` });
      } catch (err) { console.error("Error deleting course:", err); res.status(500).json({ error: err.message }); }
    });

  // ===========================================================
  // OBJECTIVE CRUD — operates on Objectives map within a course doc
  // ===========================================================

  app.post("/objectives", verifyToken, requireRole("admin"), auditLog("create", "objectives"),
    async (req, res) => {
      try {
        const { Description, course_id, CAPTEStandards, BloomsLevel } = req.body;
        if (!Description || !course_id) {
          return res.status(400).json({ error: "Validation error", message: "Description and course_id are required" });
        }
        const db = await getDb();
        const courseRef = db.collection("Courses_Objectives").doc(course_id);
        const courseDoc = await courseRef.get();
        if (!courseDoc.exists) return res.status(404).json({ error: "Not found", message: "Course not found" });
        const existing = courseDoc.data().Objectives || {};
        const keys = Object.keys(existing).map(Number).filter((n) => !isNaN(n));
        const nextKey = keys.length > 0 ? Math.max(...keys) + 1 : 1;
        const objData = { Description };
        if (CAPTEStandards) objData.CAPTEStandards = CAPTEStandards;
        if (BloomsLevel) objData.BloomsLevel = BloomsLevel;
        await courseRef.update({ [`Objectives.${nextKey}`]: objData });
        console.log(`Objective ${nextKey} added to course ${course_id} by ${req.user.email}`);
        res.status(201).json({ success: true, message: "Objective added successfully", objective: { key: String(nextKey), ...objData } });
      } catch (err) { console.error("Error creating objective:", err); res.status(500).json({ error: err.message }); }
    });

  app.put("/objectives/:key", verifyToken, requireRole("admin"), auditLog("update", "objectives"),
    async (req, res) => {
      try {
        const { key } = req.params;
        const { course_id, Description, CAPTEStandards, BloomsLevel } = req.body;
        if (!course_id) return res.status(400).json({ error: "Validation error", message: "course_id is required" });
        const db = await getDb();
        const courseRef = db.collection("Courses_Objectives").doc(course_id);
        const courseDoc = await courseRef.get();
        if (!courseDoc.exists) return res.status(404).json({ error: "Not found", message: "Course not found" });
        const existing = courseDoc.data().Objectives || {};
        if (!(key in existing)) return res.status(404).json({ error: "Not found", message: `Objective key ${key} not found in course` });
        const updates = {};
        if (Description !== undefined) updates[`Objectives.${key}.Description`] = Description;
        if (CAPTEStandards !== undefined) updates[`Objectives.${key}.CAPTEStandards`] = CAPTEStandards;
        if (BloomsLevel !== undefined) updates[`Objectives.${key}.BloomsLevel`] = BloomsLevel;
        await courseRef.update(updates);
        console.log(`Objective ${key} updated in course ${course_id} by ${req.user.email}`);
        res.json({ success: true, message: "Objective updated successfully" });
      } catch (err) { console.error("Error updating objective:", err); res.status(500).json({ error: err.message }); }
    });

  app.delete("/objectives/:key", verifyToken, requireRole("admin"), auditLog("delete", "objectives"),
    async (req, res) => {
      try {
        const { key } = req.params;
        const { course_id } = req.body;
        if (!course_id) return res.status(400).json({ error: "Validation error", message: "course_id is required" });
        const db = await getDb();
        const courseRef = db.collection("Courses_Objectives").doc(course_id);
        const courseDoc = await courseRef.get();
        if (!courseDoc.exists) return res.status(404).json({ error: "Not found", message: "Course not found" });
        await courseRef.update({ [`Objectives.${key}`]: await fieldDelete() });
        console.log(`Objective ${key} deleted from course ${course_id} by ${req.user.email}`);
        res.json({ success: true, message: `Objective ${key} deleted successfully` });
      } catch (err) { console.error("Error deleting objective:", err); res.status(500).json({ error: err.message }); }
    });

  // ===========================================================
  // CAPTE STANDARDS CRUD (Capte_Standards)
  // Fields: objective_code, objective_text, year, updated_at, updated_by
  // ===========================================================

  app.post("/Capte_Standards", strictRateLimit, verifyToken, requireRole("admin"),
    auditLog("create", "Capte_Standards"), async (req, res) => {
      try {
        const { objective_code, objective_text, year } = req.body;
        if (!objective_code || !objective_text) {
          return res.status(400).json({ error: "Validation error", message: "objective_code and objective_text are required" });
        }
        const db = await getDb();
        const standardData = {
          objective_code, objective_text,
          year: year || null,
          updated_at: await serverTimestamp(),
          updated_by: req.user.email,
        };
        const docRef = await db.collection("Capte_Standards").add(standardData);
        standardCache.clear();
        console.log(`CAPTE Standard created by ${req.user.email}: ${objective_code}`);
        res.status(201).json({ success: true, message: "CAPTE Standard created successfully", standard: { id: docRef.id, ...standardData } });
      } catch (err) { console.error("Error creating CAPTE standard:", err); res.status(500).json({ error: err.message }); }
    });

  app.put("/Capte_Standards/:id", strictRateLimit, verifyToken, requireRole("admin"),
    auditLog("update", "Capte_Standards"), async (req, res) => {
      try {
        const { id } = req.params;
        const { objective_code, objective_text, year } = req.body;
        const db = await getDb();
        const docRef = db.collection("Capte_Standards").doc(id);
        const doc = await docRef.get();
        if (!doc.exists) return res.status(404).json({ error: "Not found", message: "CAPTE Standard not found" });
        const updateData = { updated_at: await serverTimestamp(), updated_by: req.user.email };
        if (objective_code !== undefined) updateData.objective_code = objective_code;
        if (objective_text !== undefined) updateData.objective_text = objective_text;
        if (year !== undefined) updateData.year = year;
        await docRef.update(updateData);
        standardCache.clear();
        console.log(`CAPTE Standard updated by ${req.user.email}: ${id}`);
        res.json({ success: true, message: "CAPTE Standard updated successfully", standard: { id, ...doc.data(), ...updateData } });
      } catch (err) { console.error("Error updating CAPTE standard:", err); res.status(500).json({ error: err.message }); }
    });

  app.delete("/Capte_Standards/:id", strictRateLimit, verifyToken, requireRole("admin"),
    auditLog("delete", "Capte_Standards"), async (req, res) => {
      try {
        const { id } = req.params;
        const db = await getDb();
        const docRef = db.collection("Capte_Standards").doc(id);
        const doc = await docRef.get();
        if (!doc.exists) return res.status(404).json({ error: "Not found", message: "CAPTE Standard not found" });
        const standardData = doc.data();
        await docRef.delete();
        standardCache.clear();
        console.log(`CAPTE Standard deleted by ${req.user.email}: ${id} (${standardData.objective_code})`);
        res.json({ success: true, message: `CAPTE Standard "${standardData.objective_code}" deleted successfully` });
      } catch (err) { console.error("Error deleting CAPTE standard:", err); res.status(500).json({ error: err.message }); }
    });

  // ===========================================================
  // CACHE MANAGEMENT
  // ===========================================================

  app.post("/cache/clear", async (_req, res) => {
    standardCache.clear();
    res.json({ ok: true, message: "All caches cleared" });
  });

  // ===========================================================
  // ADMIN / USER MANAGEMENT
  // ===========================================================

  app.get("/admin/users", verifyToken, requireRole("admin"), async (req, res) => {
    try {
      const db = await getDb();
      const adm = await getAdmin();
      const listUsersResult = await adm.auth().listUsers(1000);
      const userDocs = await db.collection("users").get();
      const statusMap = {};
      userDocs.forEach((doc) => { statusMap[doc.id] = doc.data().status || "active"; });
      const users = listUsersResult.users.map((user) => {
        let role = user.customClaims?.role || "viewer";
        if (isAllowlistedAdmin(user.email)) role = "admin";
        return {
          uid: user.uid, email: user.email, displayName: user.displayName,
          role, status: statusMap[user.uid] || "active",
          emailVerified: user.emailVerified, disabled: user.disabled,
          createdAt: user.metadata.creationTime, lastSignIn: user.metadata.lastSignInTime,
        };
      });
      res.json({ success: true, count: users.length, users });
    } catch (err) { console.error("Error listing users:", err); res.status(500).json({ error: err.message }); }
  });

  app.put("/users/:uid/role", strictRateLimit, verifyToken, requireRole("admin"),
    validateRequest("roleUpdateSchema"), auditLog("role_change", "users"), async (req, res) => {
      try {
        const adm = await getAdmin();
        const { uid } = req.params;
        const { role } = req.body;
        const user = await adm.auth().getUser(uid);
        const oldRole = user.customClaims?.role || "viewer";
        if (isAllowlistedAdmin(user.email)) {
          return res.status(403).json({ error: "Forbidden", message: `Cannot modify role of allowlisted admin: ${user.email}` });
        }
        await adm.auth().setCustomUserClaims(uid, { role });
        console.log(`Role changed by ${req.user.email}: ${user.email} (${oldRole} -> ${role})`);
        res.json({ success: true, message: `Role updated from '${oldRole}' to '${role}' for user ${user.email}`, user: { uid: user.uid, email: user.email, oldRole, newRole: role } });
      } catch (err) { console.error("Error updating user role:", err); res.status(500).json({ error: err.message }); }
    });

  app.put("/users/:uid/status", strictRateLimit, verifyToken, requireRole("admin"),
    auditLog("status_change", "users"), async (req, res) => {
      try {
        const db = await getDb();
        const adm = await getAdmin();
        const { uid } = req.params;
        const { status } = req.body;
        const validStatuses = ["active", "inactive", "suspended", "pending"];
        if (!validStatuses.includes(status)) {
          return res.status(400).json({ error: "Invalid status", message: `Status must be one of: ${validStatuses.join(", ")}` });
        }
        const user = await adm.auth().getUser(uid);
        const userDoc = { email: user.email, displayName: user.displayName, status, updatedAt: await serverTimestamp() };
        await db.collection("users").doc(uid).set(userDoc, { merge: true });
        console.log(`Status updated by ${req.user.email}: ${user.email} -> ${status}`);
        res.json({ success: true, message: `Status updated to '${status}' for user ${user.email}`, user: { uid: user.uid, email: user.email, status } });
      } catch (err) { console.error("Error updating user status:", err); res.status(500).json({ error: err.message }); }
    });

  app.delete("/users/:uid", strictRateLimit, verifyToken, requireRole("admin"),
    auditLog("delete", "users"), async (req, res) => {
      try {
        const adm = await getAdmin();
        const { uid } = req.params;
        const user = await adm.auth().getUser(uid);
        if (isAllowlistedAdmin(user.email)) {
          return res.status(403).json({ error: "Forbidden", message: `Cannot delete allowlisted admin: ${user.email}` });
        }
        await adm.auth().deleteUser(uid);
        console.log(`User deleted by ${req.user.email}: ${user.email}`);
        res.json({ success: true, message: `User ${user.email} has been deleted` });
      } catch (err) { console.error("Error deleting user:", err); res.status(500).json({ error: err.message }); }
    });

  // ===========================================================
  // AUTH
  // ===========================================================

  app.get("/auth/me", verifyToken, async (req, res) => {
    try {
      const user = req.user;
      res.json({
        uid: user.uid, email: user.email,
        displayName: user.email?.split("@")[0] || "User",
        role: user.role || "viewer",
        isAllowlistedAdmin: isAllowlistedAdmin(user.email),
        emailVerified: user.email_verified || false,
      });
    } catch (error) { console.error("Error in /auth/me:", error); res.status(500).json({ error: "Failed to fetch user profile" }); }
  });

  // ===========================================================
  // AUDIT LOGS
  // ===========================================================

  app.get("/admin/audit-logs", verifyToken, requireRole("admin"), async (req, res) => {
    try {
      const db = await getDb();
      const { limit = 50, action, collection, userId, startDate, endDate } = req.query;
      let query = db.collection("audit_log").orderBy("timestamp", "desc");
      if (action) query = query.where("action", "==", action);
      if (collection) query = query.where("collection", "==", collection);
      if (userId) query = query.where("userId", "==", userId);
      if (startDate) query = query.where("timestamp", ">=", new Date(startDate));
      if (endDate) query = query.where("timestamp", "<=", new Date(endDate));
      const maxLimit = Math.min(parseInt(limit) || 50, 200);
      query = query.limit(maxLimit);
      const snapshot = await query.get();
      const logs = snapshot.docs.map((doc) => {
        const data = doc.data();
        return { id: doc.id, ...data, timestamp: data.timestamp?.toDate?.()?.toISOString() || null };
      });
      res.json({ logs, count: logs.length, hasMore: logs.length === maxLimit });
    } catch (error) { console.error("Error fetching audit logs:", error); res.status(500).json({ error: "Failed to fetch audit logs" }); }
  });

  app.get("/admin/audit-logs/stats", verifyToken, requireRole("admin"), async (req, res) => {
    try {
      const db = await getDb();
      const snapshot = await db.collection("audit_log").orderBy("timestamp", "desc").limit(500).get();
      const stats = { total: snapshot.size, byAction: {}, byCollection: {}, byUser: {}, recentActivity: [] };
      snapshot.docs.forEach((doc) => {
        const data = doc.data();
        stats.byAction[data.action] = (stats.byAction[data.action] || 0) + 1;
        stats.byCollection[data.collection] = (stats.byCollection[data.collection] || 0) + 1;
        const userKey = data.userEmail || data.userId;
        if (userKey) stats.byUser[userKey] = (stats.byUser[userKey] || 0) + 1;
      });
      stats.recentActivity = snapshot.docs.slice(0, 10).map((doc) => {
        const data = doc.data();
        return { id: doc.id, action: data.action, collection: data.collection, userEmail: data.userEmail, timestamp: data.timestamp?.toDate?.()?.toISOString() || null };
      });
      res.json(stats);
    } catch (error) { console.error("Error fetching audit log stats:", error); res.status(500).json({ error: "Failed to fetch audit log statistics" }); }
  });

  _app = app;
  return _app;
}

// ============================================================================
// AI MAPPING (Callable Cloud Function)
// ============================================================================

async function runGeminiMapping(objectiveText) {
  const genAI = await getGenAI();
  const model = genAI.getGenerativeModel({ model: "gemini-2.5-pro" });
  const prompt = `
You are an expert in accreditation mapping.

Map the following course objective to the most relevant CAPTE standard.

Return ONLY valid JSON:
{
  "standardId": "CAPTE_7D",
  "confidence": 0.0-1.0,
  "rationale": "short explanation"
}

Objective:
"${objectiveText}"
`;
  const result = await model.generateContent(prompt);
  const responseText = result.response.text();
  let parsed;
  try { parsed = JSON.parse(responseText); }
  catch (e) { console.error("Gemini raw output:", responseText); throw new Error("Gemini returned invalid JSON"); }
  return { standardId: parsed.standardId, confidence: parsed.confidence, rationale: parsed.rationale, model: "gemini-2.5-pro", promptVersion: "v1" };
}

// ============================================================================
// EXPORTS — these are the only things Firebase CLI needs at module load
// ============================================================================

export const api = functions.https.onRequest(async (req, res) => {
  const app = await getApp();
  return app(req, res);
});

export const runAiMapping = functions.https.onCall(async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Authentication required");
  }
  const { objectiveId, courseId } = data;
  if (!objectiveId || !courseId) {
    throw new functions.https.HttpsError("invalid-argument", "objectiveId and courseId are required");
  }
  const db = await getDb();
  const courseSnap = await db.collection("Courses_Objectives").doc(courseId).get();
  if (!courseSnap.exists) throw new functions.https.HttpsError("not-found", "Course not found");
  const objectives = courseSnap.data().Objectives || {};
  const firstObj = objectives[objectiveId];
  if (!firstObj) throw new functions.https.HttpsError("not-found", "Objective not found in course");
  const finalSnap = await db.collection("finalMappings").doc(`${courseId}_${objectiveId}`).get();
  if (finalSnap.exists && finalSnap.data().source === "human") return { skipped: true };
  const aiResult = await runGeminiMapping(firstObj.Description ?? "");
  await db.collection("aiMappings").doc(`${courseId}_${objectiveId}`).set({ ...aiResult, generatedAt: await serverTimestamp() });
  return { success: true };
});
