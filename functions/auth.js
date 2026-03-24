import express from "express";
import cors from "cors";
import admin from "firebase-admin";
import {
  verifyToken,
  requireRole,
  auditLog,
} from "./middleware/auth.js";
import { strictRateLimit } from "./middleware/rateLimiter.js";
import { validateRequest, roleUpdateSchema } from "./middleware/validation.js";

const router = express.Router();
router.use(cors({ origin: true, methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"], allowedHeaders: ["Content-Type", "Authorization"] }));
router.options("*", cors());

let _db;
function getDb() {
  if (!_db) _db = admin.firestore();
  return _db;
}

/**
 * Get current authenticated user info
 * @route GET /auth/me
 * @access Private - requires valid Firebase auth token
 * @returns User profile with role and admin status
 */
router.get("/auth/me", verifyToken, async (req, res) => {
  try {
    const user = req.user;
    res.json({
      uid: user.uid,
      email: user.email,
      displayName: user.email?.split("@")[0] || "User",
      role: user.role || "viewer",
      emailVerified: user.email_verified || false,
    });
  } catch (error) {
    console.error("Error in /auth/me:", error);
    res.status(500).json({ error: "Failed to fetch user profile" });
  }
});

router.post(
  "/admin/users",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  auditLog("create", "users"),
  async (req, res) => {
    try {
      const { email, role = "viewer" } = req.body;

      if (!email) {
        return res.status(400).json({ error: "Email is required" });
      }
      if (!["admin", "viewer"].includes(role)) {
        return res.status(400).json({ error: "Role must be admin or viewer" });
      }

      // Check for duplicate
      const existing = await getDb()
        .collection("Users")
        .where("email", "==", email)
        .limit(1)
        .get();

      if (!existing.empty) {
        return res.status(409).json({ error: "A user with this email already exists" });
      }

      await getDb().collection("Users").add({
        email,
        role,
        status: "active",
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      });

      console.log(`✅ User pre-provisioned by ${req.user.email}: ${email} (${role})`);
      res.status(201).json({
        success: true,
        user: {
          uid: null,
          email,
          displayName: null,
          role,
          status: "active",
          emailVerified: false,
          disabled: false,
          createdAt: new Date().toISOString(),
          lastSignIn: null,
        },
      });
    } catch (err) {
      console.error("Error creating user:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

/**
 * List all users
 * @route GET /admin/users
 * @access Private - requires admin role
 * @returns Array of all users with their roles and profiles
 */
router.get("/admin/users", verifyToken, requireRole("admin"), async (req, res) => {
  try {
    const [listUsersResult, usersDocs] = await Promise.all([
      admin.auth().listUsers(1000),
      getDb().collection("Users").get(),
    ]);

    const usersMap = {};
    usersDocs.forEach((doc) => {
      const data = doc.data();
      if (data.email) {
        usersMap[data.email] = {
          role: data.role || "viewer",
          status: data.status || "active",
        };
      }
    });

    const authEmails = new Set();
    const users = listUsersResult.users.map((user) => {
      authEmails.add(user.email);
      const firestoreData = usersMap[user.email];
      return {
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        role: firestoreData?.role || user.customClaims?.role || "viewer",
        status: firestoreData?.status || "active",
        emailVerified: user.emailVerified,
        disabled: user.disabled,
        createdAt: user.metadata.creationTime,
        lastSignIn: user.metadata.lastSignInTime,
      };
    });

    // Include pre-provisioned Users docs that haven't signed in yet
    usersDocs.forEach((doc) => {
      const data = doc.data();
      if (data.email && !authEmails.has(data.email)) {
        users.push({
          uid: data.uid || null,
          email: data.email,
          displayName: null,
          role: data.role || "viewer",
          status: data.status || "active",
          emailVerified: false,
          disabled: false,
          createdAt: null,
          lastSignIn: null,
        });
      }
    });

    res.json({ success: true, count: users.length, users });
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
router.put(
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

      await admin.auth().setCustomUserClaims(uid, { role });

      const db = admin.firestore();
      const usersSnap = await db
        .collection("Users")
        .where("email", "==", user.email)
        .limit(1)
        .get();

      if (!usersSnap.empty) {
        await usersSnap.docs[0].ref.update({ role, uid });
      } else {
        await db.collection("Users").add({
          email: user.email,
          uid,
          role,
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });
      }

      console.log(`✅ Role changed by ${req.user.email}: ${user.email} (${oldRole} → ${role})`);
      res.json({
        success: true,
        message: `Role updated from '${oldRole}' to '${role}' for user ${user.email}`,
        user: { uid: user.uid, email: user.email, oldRole, newRole: role },
      });
    } catch (err) {
      console.error("Error updating user role:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

/**
 * Update user status
 * @route PUT /users/:uid/status
 * @access Private - requires admin role
 * @body { status: "active" | "inactive" | "suspended" | "pending" }
 * @returns Success message
 */
router.put(
  "/users/:uid/status",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  auditLog("status_change", "users"),
  async (req, res) => {
    try {
      const { uid } = req.params;
      const { status } = req.body;

      const validStatuses = ["active", "inactive", "suspended", "pending"];
      if (!validStatuses.includes(status)) {
        return res.status(400).json({
          error: "Invalid status",
          message: `Status must be one of: ${validStatuses.join(", ")}`,
        });
      }

      const user = await admin.auth().getUser(uid);
      const db = getDb();
      const usersSnap = await db
        .collection("Users")
        .where("email", "==", user.email)
        .limit(1)
        .get();

      if (!usersSnap.empty) {
        await usersSnap.docs[0].ref.update({
          status,
          uid,
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
      } else {
        await db.collection("Users").add({
          email: user.email,
          uid,
          role: "viewer",
          status,
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });
      }

      console.log(`✅ Status updated by ${req.user.email}: ${user.email} → ${status}`);
      res.json({
        success: true,
        message: `Status updated to '${status}' for user ${user.email}`,
        user: { uid: user.uid, email: user.email, status },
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
router.delete(
  "/users/:uid",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  auditLog("delete", "users"),
  async (req, res) => {
    try {
      const { uid } = req.params;
      const user = await admin.auth().getUser(uid);
      await admin.auth().deleteUser(uid);
      console.log(`✅ User deleted by ${req.user.email}: ${user.email}`);
      res.json({ success: true, message: `User ${user.email} has been deleted` });
    } catch (err) {
      console.error("Error deleting user:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

/**
 * Get audit logs
 * @route GET /admin/audit-logs
 * @access Private - Admin only
 * @query limit, action, collection, userId, startDate, endDate
 * @returns Array of audit log entries
 */
router.get("/admin/audit-logs", verifyToken, requireRole("admin"), async (req, res) => {
  try {
    const { limit = 50, action, collection, userId, startDate, endDate } = req.query;

    let query = getDb().collection("audit_log").orderBy("timestamp", "desc");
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
      return {
        id: doc.id,
        ...data,
        timestamp: data.timestamp?.toDate?.()?.toISOString() || null,
      };
    });

    res.json({ logs, count: logs.length, hasMore: logs.length === maxLimit });
  } catch (error) {
    console.error("Error fetching audit logs:", error);
    res.status(500).json({ error: "Failed to fetch audit logs" });
  }
});

/**
 * Get audit log statistics
 * @route GET /admin/audit-logs/stats
 * @access Private - Admin only
 * @returns Statistics about audit log entries
 */
router.get("/admin/audit-logs/stats", verifyToken, requireRole("admin"), async (req, res) => {
  try {
    const snapshot = await getDb()
      .collection("audit_log")
      .orderBy("timestamp", "desc")
      .limit(500)
      .get();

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
      return {
        id: doc.id,
        action: data.action,
        collection: data.collection,
        userEmail: data.userEmail,
        timestamp: data.timestamp?.toDate?.()?.toISOString() || null,
      };
    });

    res.json(stats);
  } catch (error) {
    console.error("Error fetching audit log stats:", error);
    res.status(500).json({ error: "Failed to fetch audit log statistics" });
  }
});

export default router;