import { https } from "firebase-functions/v1";
import express from "express";
import cors from "cors";
import admin from "firebase-admin";
import { verifyToken, requireRole, auditLog, isAllowlistedAdmin } from "./middleware/auth.js";
import { apiRateLimit, strictRateLimit } from "./middleware/rateLimiter.js";
import { validateRequest, roleUpdateSchema } from "./middleware/validation.js";

if (!admin.apps.length) {
  admin.initializeApp();
}
const db = admin.firestore();

const app = express();
app.use(cors({ origin: true }));
app.use(express.json()); // Parse JSON request bodies

// Apply rate limiting to all API routes
app.use("/", apiRateLimit);

// TTL Cache implementation
function createTTLCache(ttlMs) {
  const map = new Map();

  return {
    get(key) {
      const entry = map.get(key);
      if (!entry) return null;
      if (Date.now() > entry.expiresAt) {
        map.delete(key);
        return null;
      }
      return entry.value;
    },
    set(key, value) {
      map.set(key, { value, expiresAt: Date.now() + ttlMs });
    },
    delete(key) {
      map.delete(key);
    },
    clear() {
      map.clear();
    }
  };
}

const OBJECTIVE_TTL_MS = 10 * 60 * 1000;
const STANDARD_TTL_MS = 10 * 60 * 1000;

const objectiveCache = createTTLCache(OBJECTIVE_TTL_MS);
const standardCache = createTTLCache(STANDARD_TTL_MS);

// Bulk fetch objectives with caching
async function getObjectivesBulkCached(objIds) {
  const unique = Array.from(new Set((objIds || []).filter(Boolean)));

  const byId = new Map();
  const missing = [];

  // Check cache first
  for (const id of unique) {
    const cached = objectiveCache.get(id);
    if (cached) {
      byId.set(id, cached);
    } else {
      missing.push(id);
    }
  }

  // Fetch missing objectives in batches of 10 (Firestore 'in' query limit)
  for (let i = 0; i < missing.length; i += 10) {
    const chunk = missing.slice(i, i + 10);

    const qs = await db
      .collection("objectives")
      .where(admin.firestore.FieldPath.documentId(), "in", chunk)
      .get();

    for (const d of qs.docs) {
      const obj = { id: d.id, ...d.data() };
      objectiveCache.set(d.id, obj);
      byId.set(d.id, obj);
    }
  }

  return byId;
}

app.get("/courses", async (req, res) => {
  try {
    const snapshot = await db.collection("courses").get();
    const courses = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));

    // Collect all objective IDs
    const allObjIds = [];
    for (const c of courses) {
      const ids = Array.isArray(c.objectives) ? c.objectives : [];
      allObjIds.push(...ids);
    }

    // Bulk fetch with caching
    const objectivesById = await getObjectivesBulkCached(allObjIds);

    // Expand objectives for each course
    const data = courses.map((course) => {
      const ids = Array.isArray(course.objectives) ? course.objectives : [];
      const expanded = ids.map((id) => objectivesById.get(id)).filter(Boolean);

      return {
        ...course,
        objectives_expanded: expanded
      };
    });

    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/objectives", async (req, res) => {
  try {
    const snapshot = await db.collection("objectives").get();
    const data = snapshot.docs.map(doc => {
      const obj = { id: doc.id, ...doc.data() };
      objectiveCache.set(doc.id, obj); // warm the cache
      return obj;
    });
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/capte_standards_v2", async (req, res) => {
  try {
    // Check cache first
    const cachedAll = standardCache.get("__all__");
    if (cachedAll) {
      return res.json(cachedAll);
    }

    const snapshot = await db.collection("capte_standards_v2").get();
    const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));

    // Cache the results
    standardCache.set("__all__", data);

    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/client_mappings", async (req, res) => {
  try {
    const snapshot = await db.collection("client_mappings").get();
    const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/course_objectives", async (req, res) => {
  try {
    const snapshot = await db.collection("course_objectives").get();
    const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Cache management endpoint
app.post("/cache/clear", async (req, res) => {
  objectiveCache.clear();
  standardCache.clear();
  res.json({ ok: true, message: "All caches cleared" });
});

/**
 * List all users
 * @route GET /admin/users
 * @access Private - requires admin role
 * @returns Array of all users with their roles and profiles
 */
app.get("/admin/users", verifyToken, requireRole("admin"), async (req, res) => {
  try {
    const listUsersResult = await admin.auth().listUsers(1000);

    // Fetch user status from Firestore for all users
    const userDocs = await db.collection("users").get();
    const statusMap = {};
    userDocs.forEach((doc) => {
      const data = doc.data();
      statusMap[doc.id] = data.status || "active"; // Default to active
    });

    const users = listUsersResult.users.map((user) => ({
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      role: user.customClaims?.role || "viewer",
      status: statusMap[user.uid] || "active", // Include status from Firestore
      emailVerified: user.emailVerified,
      disabled: user.disabled,
      createdAt: user.metadata.creationTime,
      lastSignIn: user.metadata.lastSignInTime,
    }));

    res.json({
      success: true,
      count: users.length,
      users: users,
    });
  } catch (err) {
    console.error("Error listing users:", err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * Update user role
 * @route PUT /users/:uid/role
 * @access Private - requires admin role
 * @body { role: "admin" | "viewer" }
 * @returns Updated user info
 */
app.put(
  "/users/:uid/role",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  validateRequest(roleUpdateSchema),
  auditLog("role_change", "users"),
  async (req, res) => {
    try {
      const { uid } = req.params;
      const { role } = req.body;

      const user = await admin.auth().getUser(uid);
      const oldRole = user.customClaims?.role || "viewer";

      // Protect allowlisted admins from role changes
      if (isAllowlistedAdmin(user.email)) {
        console.log(
          `⛔ Blocked attempt by ${req.user.email} to change role of allowlisted admin: ${user.email}`,
        );
        return res.status(403).json({
          error: "Forbidden",
          message: `Cannot modify role of allowlisted admin: ${user.email}`,
        });
      }

      await admin.auth().setCustomUserClaims(uid, { role });

      console.log(
        `✅ Role changed by ${req.user.email}: ${user.email} (${oldRole} → ${role})`,
      );

      res.json({
        success: true,
        message: `Role updated from '${oldRole}' to '${role}' for user ${user.email}`,
        user: {
          uid: user.uid,
          email: user.email,
          oldRole,
          newRole: role,
        },
      });
    } catch (err) {
      console.error("Error updating user role:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

/**
 * Update user status in Firestore
 * @route PUT /users/:uid/status
 * @access Private - requires admin role
 * @body { status: "active" | "inactive" | "suspended" | "pending" }
 * @returns Success message
 */
app.put(
  "/users/:uid/status",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  auditLog("status_change", "users"),
  async (req, res) => {
    try {
      const { uid } = req.params;
      const { status } = req.body;

      // Validate status value
      const validStatuses = ["active", "inactive", "suspended", "pending"];
      if (!validStatuses.includes(status)) {
        return res.status(400).json({
          error: "Invalid status",
          message: `Status must be one of: ${validStatuses.join(", ")}`,
        });
      }

      const user = await admin.auth().getUser(uid);

      // Create or update user document in Firestore with status
      const userDoc = {
        email: user.email,
        displayName: user.displayName,
        status: status,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      };

      await db.collection("users").doc(uid).set(userDoc, { merge: true });

      console.log(
        `✅ Status updated by ${req.user.email}: ${user.email} → ${status}`,
      );

      res.json({
        success: true,
        message: `Status updated to '${status}' for user ${user.email}`,
        user: {
          uid: user.uid,
          email: user.email,
          status: status,
        },
      });
    } catch (err) {
      console.error("Error updating user status:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

/**
 * Delete user
 * @route DELETE /users/:uid
 * @access Private - requires admin role
 * @returns Success message
 */
app.delete(
  "/users/:uid",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  auditLog("delete", "users"),
  async (req, res) => {
    try {
      const { uid } = req.params;

      const user = await admin.auth().getUser(uid);

      // Protect allowlisted admins from deletion
      if (isAllowlistedAdmin(user.email)) {
        console.log(
          `⛔ Blocked attempt by ${req.user.email} to delete allowlisted admin: ${user.email}`,
        );
        return res.status(403).json({
          error: "Forbidden",
          message: `Cannot delete allowlisted admin: ${user.email}`,
        });
      }

      await admin.auth().deleteUser(uid);

      console.log(
        `✅ User deleted by ${req.user.email}: ${user.email}`,
      );

      res.json({
        success: true,
        message: `User ${user.email} has been deleted`,
      });
    } catch (err) {
      console.error("Error deleting user:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

/**
 * Get current authenticated user info
 * @route GET /auth/me
 * @access Private - requires valid Firebase auth token
 * @returns User profile with role and admin status
 */
app.get("/auth/me", verifyToken, async (req, res) => {
  try {
    const user = req.user;

    // Check if user is an allowlisted admin
    const isAllowlisted = isAllowlistedAdmin(user.email);

    res.json({
      uid: user.uid,
      email: user.email,
      displayName: user.email?.split('@')[0] || 'User',
      role: user.role || 'viewer',
      isAllowlistedAdmin: isAllowlisted,
      emailVerified: user.email_verified || false
    });
  } catch (error) {
    console.error("Error in /auth/me:", error);
    res.status(500).json({ error: "Failed to fetch user profile" });
  }
});

export const api = https.onRequest(app);