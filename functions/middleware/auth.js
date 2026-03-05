/**
 * Authentication Middleware for KSPT API
 *
 * Provides JWT token verification and role-based authorization for Express routes.
 */

import admin from "firebase-admin";

// Re-export audit middleware
export { auditLog } from "./auditLog.js";

/**
 * Verify Firebase ID token from Authorization header
 * Attaches decoded token with user info to req.user
 *
 * Usage:
 *   app.get("/protected", verifyToken, (req, res) => {
 *     const { uid, email, role } = req.user;
 *     // ... handle request
 *   });
 */
export async function verifyToken(req, res, next) {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        error: "Unauthorized",
        message:
          'No authentication token provided. Include "Authorization: Bearer <token>" header.',
      });
    }

    const token = authHeader.split("Bearer ")[1];

    if (!token) {
      return res.status(401).json({
        error: "Unauthorized",
        message: 'Invalid token format. Expected "Bearer <token>".',
      });
    }

    // Verify the ID token
    const decodedToken = await admin.auth().verifyIdToken(token);

    // Role from custom claims first
    let userRole = decodedToken.role;

    // Fallback: check Firestore Users collection if no custom claim
    if (!userRole) {
      const db = admin.firestore();
      const usersSnap = await db
        .collection("Users")
        .where("email", "==", decodedToken.email)
        .limit(1)
        .get();

      if (!usersSnap.empty) {
        const docData = usersSnap.docs[0].data();
        userRole = docData.role || "viewer";

        // Backfill uid if missing on legacy docs
        if (!docData.uid) {
          await usersSnap.docs[0].ref.update({ uid: decodedToken.uid });
        }

        // Sync the custom claim so future requests are fast
        await admin
          .auth()
          .setCustomUserClaims(decodedToken.uid, { role: userRole });
        console.log(
          `🔄 Synced role from Firestore: ${decodedToken.email} → ${userRole}`,
        );
      } else {
        // Auto-create Users doc for first-time sign-in
        userRole = "viewer";
        await db.collection("Users").add({
          email: decodedToken.email,
          uid: decodedToken.uid,
          role: userRole,
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        await admin
          .auth()
          .setCustomUserClaims(decodedToken.uid, { role: userRole });
        console.log(
          `📝 Auto-created Users doc: ${decodedToken.email} (viewer)`,
        );
      }
    }

    // Attach user info to request object
    req.user = {
      uid: decodedToken.uid,
      email: decodedToken.email,
      role: userRole,
      emailVerified: decodedToken.email_verified,
    };

    // Log authentication for debugging (remove in production if needed)
    console.log(`✅ Authenticated: ${req.user.email} (${req.user.role})`);

    next();
  } catch (error) {
    console.error("❌ Token verification failed:", error.message);

    // Provide specific error messages for common issues
    if (error.code === "auth/id-token-expired") {
      return res.status(401).json({
        error: "Unauthorized",
        message: "Token has expired. Please log in again.",
      });
    }

    if (error.code === "auth/argument-error") {
      return res.status(401).json({
        error: "Unauthorized",
        message: "Invalid token format.",
      });
    }

    return res.status(401).json({
      error: "Unauthorized",
      message: "Failed to verify authentication token.",
    });
  }
}

/**
 * Require specific role(s) to access endpoint
 * Must be used AFTER verifyToken middleware
 *
 * Usage:
 *   // Single role
 *   app.delete("/courses/:id", verifyToken, requireRole('admin'), (req, res) => { ... });
 *
 *   // Multiple roles (any of them)
 *   app.post("/courses", verifyToken, requireRole('admin'), (req, res) => { ... });
 *
 * @param {...string} allowedRoles - One or more roles that are allowed
 */
export function requireRole(...allowedRoles) {
  return (req, res, next) => {
    // Ensure verifyToken was called first
    if (!req.user) {
      return res.status(401).json({
        error: "Unauthorized",
        message: "Authentication required. Use verifyToken middleware first.",
      });
    }

    const userRole = req.user.role;

    // Check if user's role is in the allowed roles
    if (!allowedRoles.includes(userRole)) {
      console.log(
        `⛔ Access denied: ${req.user.email} (${userRole}) attempted to access ${req.method} ${req.path}`,
      );

      return res.status(403).json({
        error: "Forbidden",
        message: `Insufficient permissions. Required role: ${allowedRoles.join(" or ")}. Your role: ${userRole}.`,
      });
    }

    // Log successful authorization
    console.log(
      `✅ Authorized: ${req.user.email} (${userRole}) accessing ${req.method} ${req.path}`,
    );

    next();
  };
}

/**
 * Optional authentication - verifies token if provided, but allows anonymous access
 * Useful for endpoints that have different behavior for authenticated users
 *
 * Usage:
 *   app.get("/public", optionalAuth, (req, res) => {
 *     if (req.user) {
 *       // Authenticated user
 *     } else {
 *       // Anonymous user
 *     }
 *   });
 */
export async function optionalAuth(req, res, next) {
  const authHeader = req.headers.authorization;

  // If no token provided, continue without authentication
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    req.user = null;
    return next();
  }

  // If token is provided, verify it
  try {
    const token = authHeader.split("Bearer ")[1];
    const decodedToken = await admin.auth().verifyIdToken(token);

    let userRole = decodedToken.role;

    // Fallback: check Firestore Users collection if no custom claim
    if (!userRole) {
      const db = admin.firestore();
      const usersSnap = await db
        .collection("Users")
        .where("email", "==", decodedToken.email)
        .limit(1)
        .get();

      if (!usersSnap.empty) {
        const docData = usersSnap.docs[0].data();
        userRole = docData.role || "viewer";
        if (!docData.uid) {
          await usersSnap.docs[0].ref.update({ uid: decodedToken.uid });
        }
        await admin
          .auth()
          .setCustomUserClaims(decodedToken.uid, { role: userRole });
      } else {
        userRole = "viewer";
        await db.collection("Users").add({
          email: decodedToken.email,
          uid: decodedToken.uid,
          role: userRole,
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        await admin
          .auth()
          .setCustomUserClaims(decodedToken.uid, { role: userRole });
      }
    }

    req.user = {
      uid: decodedToken.uid,
      email: decodedToken.email,
      role: userRole,
      emailVerified: decodedToken.email_verified,
    };
  } catch (error) {
    // Invalid token - treat as anonymous
    console.log(
      `⚠️  Optional auth failed, continuing as anonymous: ${error.message}`,
    );
    req.user = null;
  }

  next();
}

