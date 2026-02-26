// functions/src/middleware/auth.js

import admin from "firebase-admin";

export { auditLog, captureOriginal } from "./auditLog.js";

function getDb() {
  return admin.firestore();
}
async function getRoleFromUsersByEmail(email) {
  if (!email) return null;

  const emailLower = String(email).toLowerCase();

const snap = await getDb()
    .collection("Users")
    .where("email", "==", emailLower)
    .limit(1)
    .get();

  if (snap.empty) return null;

  const data = snap.docs[0].data();
  if (data && (data.role === "admin" || data.role === "viewer")) return data.role;

  return null;
}

export async function verifyToken(req, res, next) {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        error: "Unauthorized",
        message: 'No authentication token provided. Include "Authorization: Bearer <token>" header.',
      });
    }

    const token = authHeader.split("Bearer ")[1];
    if (!token) {
      return res.status(401).json({
        error: "Unauthorized",
        message: 'Invalid token format. Expected "Bearer <token>".',
      });
    }

    const decodedToken = await admin.auth().verifyIdToken(token);

    const email = decodedToken.email || null;
    const role = await getRoleFromUsersByEmail(email);

    // Closed system: user must exist in Firestore Users collection
    if (!role) {
      return res.status(403).json({
        error: "Forbidden",
        message: "Access not permitted.",
      });
    }

    req.user = {
      uid: decodedToken.uid,
      email,
      role,
      emailVerified: decodedToken.email_verified,
    };

    next();
  } catch (error) {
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

export function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        error: "Unauthorized",
        message: "Authentication required. Use verifyToken middleware first.",
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        error: "Forbidden",
        message: `Insufficient permissions. Required role: ${allowedRoles.join(" or ")}. Your role: ${req.user.role}.`,
      });
    }

    next();
  };
}

export async function optionalAuth(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    req.user = null;
    return next();
  }

  try {
    const token = authHeader.split("Bearer ")[1];
    const decodedToken = await admin.auth().verifyIdToken(token);

    const email = decodedToken.email || null;
    const role = await getRoleFromUsersByEmail(email);

    // If not in Users, treat as anonymous
    if (!role) {
      req.user = null;
      return next();
    }

    req.user = {
      uid: decodedToken.uid,
      email,
      role,
      emailVerified: decodedToken.email_verified,
    };
  } catch {
    req.user = null;
  }

  next();
}

export function hasRoleLevel(userRole, requiredRole) {
  const hierarchy = { admin: 2, viewer: 1 };
  return (hierarchy[userRole] || 0) >= (hierarchy[requiredRole] || 0);
}

export function requireMinRole(minRole) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        error: "Unauthorized",
        message: "Authentication required.",
      });
    }

    if (!hasRoleLevel(req.user.role, minRole)) {
      return res.status(403).json({
        error: "Forbidden",
        message: `Insufficient permissions. Minimum required role: ${minRole}. Your role: ${req.user.role}.`,
      });
    }

    next();
  };
}
