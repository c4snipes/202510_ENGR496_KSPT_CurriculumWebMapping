import * as functions from "firebase-functions/v1";
import express from "express";
import cors from "cors";
import admin from "firebase-admin";
import { createHash } from "crypto";
import { inflateRawSync, inflateSync } from "zlib";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { defineSecret } from "firebase-functions/params";


import {
  verifyToken,
  optionalAuth,
  requireRole,
  auditLog,
} from "./middleware/auth.js";
import { apiRateLimit, strictRateLimit } from "./middleware/rateLimiter.js";
import { validateRequest, roleUpdateSchema } from "./middleware/validation.js";

// Initialize Firebase Admin (lightweight — safe at module level)
// This MUST run before auth middleware calls admin.auth()
if (!admin.apps.length) {
  admin.initializeApp();
}

// Lazy Firestore — defers heavy gRPC init to first request, avoids deploy timeout
let _db;
function getDb() {
  if (!_db) {
    _db = admin.firestore();
  }
  return _db;
}

const app = express();
app.use(cors({ origin: 'https://engr49x-kspt.web.app' }));
app.options('*', cors({ origin: 'https://engr49x-kspt.web.app' }));
app.use(express.json());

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
    },
  };
}

const OBJECTIVE_TTL_MS = 10 * 60 * 1000;
const STANDARD_TTL_MS = 10 * 60 * 1000;

const objectiveCache = createTTLCache(OBJECTIVE_TTL_MS);
const standardCache = createTTLCache(STANDARD_TTL_MS);
const GEMINI = defineSecret("GEMINI");
let _pdfParse = null;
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
    const userDocs = await getDb().collection("users").get();
    const statusMap = {};
    userDocs.forEach((doc) => {
      const data = doc.data();
      statusMap[doc.id] = data.status || "active"; // Default to active
    });

    const users = listUsersResult.users.map((user) => {
      // Apply allowlist logic: allowlisted admins always show as admin
      let role = user.customClaims?.role || "viewer";

      return {
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        role: role,
        status: statusMap[user.uid] || "active", // Include status from Firestore
        emailVerified: user.emailVerified,
        disabled: user.disabled,
        createdAt: user.metadata.creationTime,
        lastSignIn: user.metadata.lastSignInTime,
      };
    });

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
 * Get audit logs
 * @route GET /admin/audit-logs
 * @access Private - Admin only
 * @query limit - Number of logs to return (default 50, max 200)
 * @query action - Filter by action type (create, update, delete, role_change, status_change)
 * @query collection - Filter by collection name
 * @query userId - Filter by user ID
 * @query startDate - Filter logs after this date (ISO string)
 * @query endDate - Filter logs before this date (ISO string)
 * @returns Array of audit log entries
 */

app.get(
  "/admin/audit-logs",
  verifyToken,
  requireRole("admin"),
  async (req, res) => {
    try {
      const {
        limit = 50,
        action,
        collection,
        userId,
        startDate,
        endDate,
      } = req.query;

      // Build query
      let query = getDb().collection("audit_log").orderBy("timestamp", "desc");

      // Apply filters
      if (action) {
        query = query.where("action", "==", action);
      }
      if (collection) {
        query = query.where("collection", "==", collection);
      }
      if (userId) {
        query = query.where("userId", "==", userId);
      }
      if (startDate) {
        query = query.where("timestamp", ">=", new Date(startDate));
      }
      if (endDate) {
        query = query.where("timestamp", "<=", new Date(endDate));
      }

      // Limit results
      const maxLimit = Math.min(parseInt(limit) || 50, 200);
      query = query.limit(maxLimit);

      const snapshot = await query.get();

      const logs = snapshot.docs.map((doc) => {
        const data = doc.data();
        return {
          id: doc.id,
          ...data,
          // Convert Firestore timestamp to ISO string
          timestamp: data.timestamp?.toDate?.()?.toISOString() || null,
        };
      });

      res.json({
        logs,
        count: logs.length,
        hasMore: logs.length === maxLimit,
      });
    } catch (error) {
      console.error("Error fetching audit logs:", error);
      res.status(500).json({ error: "Failed to fetch audit logs" });
    }
  },
);

/**
 * Get audit log statistics
 * @route GET /admin/audit-logs/stats
 * @access Private - Admin only
 * @returns Statistics about audit log entries
 */

app.get(
  "/admin/audit-logs/stats",
  verifyToken,
  requireRole("admin"),
  async (req, res) => {
    try {
      // Get counts by action type
      const snapshot = await getDb()
        .collection("audit_log")
        .orderBy("timestamp", "desc")
        .limit(500) // Limit for performance
        .get();

      const stats = {
        total: snapshot.size,
        byAction: {},
        byCollection: {},
        byUser: {},
        recentActivity: [],
      };

      snapshot.docs.forEach((doc) => {
        const data = doc.data();

        // Count by action
        stats.byAction[data.action] = (stats.byAction[data.action] || 0) + 1;

        // Count by collection
        stats.byCollection[data.collection] =
          (stats.byCollection[data.collection] || 0) + 1;

        // Count by user
        const userKey = data.userEmail || data.userId;
        if (userKey) {
          stats.byUser[userKey] = (stats.byUser[userKey] || 0) + 1;
        }
      });

      // Get last 10 entries for recent activity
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
  },
);