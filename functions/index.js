import * as functions from "firebase-functions/v1";
import express from "express";
import cors from "cors";
import admin from "firebase-admin";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { spawn, spawnSync } from "child_process";
import { fileURLToPath } from "url";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { defineSecret } from "firebase-functions/params";


import {
  verifyToken,
  optionalAuth,
  requireRole,
  auditLog,
  isAllowlistedAdmin,
} from "./middleware/auth.js";
import { apiRateLimit, strictRateLimit } from "./middleware/rateLimiter.js";
import { validateRequest, roleUpdateSchema } from "./middleware/validation.js";

// Initialize Firebase Admin (lightweight — safe at module level)
// This MUST run before auth middleware calls admin.auth()
if (!admin.apps.length) {
  admin.initializeApp();
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const LOCAL_UPLOAD_ROOT = path.join(REPO_ROOT, ".local-admin-uploads");
const LOCAL_AI_LOG_ROOT = path.join(REPO_ROOT, ".local-ai-logs");
const LOCAL_VENV_PYTHON = path.join(REPO_ROOT, ".venv", "bin", "python3");
const LOCAL_AI_SCRIPT = path.join(
  REPO_ROOT,
  "AI",
  "AI analysis",
  "ai_alignment",
  "run_gemini.py",
);
const IS_FUNCTIONS_EMULATOR = process.env.FUNCTIONS_EMULATOR === "true";
const IS_LOCAL_UPLOAD_MODE = process.env.KSPT_LOCAL_UPLOAD_MODE === "1";

// Lazy Firestore — defers heavy gRPC init to first request, avoids deploy timeout
let _db;
function getDb() {
  if (!_db) {
    _db = admin.firestore();
  }
  return _db;
}

const app = express();
app.use(cors({ origin: true }));
app.use(express.json({ limit: "20mb" })); // Parse JSON request bodies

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
const MAX_ADMIN_UPLOAD_BYTES = 10 * 1024 * 1024;
const ALLOWED_ADMIN_UPLOAD_EXTENSIONS = new Set(["pdf", "doc", "docx"]);
const AI_ALIGNMENT_JOB_NAME =
  process.env.AI_ALIGNMENT_JOB_NAME || "kspt-ai-alignment";
const AI_ALIGNMENT_JOB_REGION =
  process.env.AI_ALIGNMENT_JOB_REGION || "us-central1";
const AI_ALIGNMENT_INPUT_PREFIX =
  process.env.AI_ALIGNMENT_INPUT_PREFIX || "admin_uploads/";
const AI_ALIGNMENT_OUTPUT_PREFIX =
  process.env.AI_ALIGNMENT_OUTPUT_PREFIX || "ai_alignment/outputs";

const objectiveCache = createTTLCache(OBJECTIVE_TTL_MS);
const standardCache = createTTLCache(STANDARD_TTL_MS);

function getFileExtension(fileName = "") {
  const idx = fileName.lastIndexOf(".");
  if (idx < 0) return "";
  return fileName.slice(idx + 1).toLowerCase();
}

function sanitizeFileName(fileName = "upload") {
  return fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
}

function sanitizeReportStem(stem = "report") {
  return String(stem)
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/^_+|_+$/g, "") || "report";
}

function normalizePrefix(prefix = "") {
  return String(prefix).replace(/^\/+|\/+$/g, "");
}

function getProjectId() {
  return (
    process.env.GCLOUD_PROJECT ||
    process.env.GCP_PROJECT ||
    process.env.PROJECT_ID ||
    ""
  );
}

function getDefaultStorageBucketName() {
  const configuredBucket =
    process.env.ADMIN_UPLOAD_BUCKET_NAME ||
    process.env.STORAGE_BUCKET ||
    admin.app().options.storageBucket;

  if (configuredBucket) {
    return configuredBucket;
  }

  const projectId = getProjectId();
  return projectId ? `${projectId}.firebasestorage.app` : "";
}

function getAdminUploadBucket() {
  const bucketName = getDefaultStorageBucketName();
  return bucketName ? admin.storage().bucket(bucketName) : admin.storage().bucket();
}

function getAiOutputBucketName(fallbackBucketName = "") {
  return (
    process.env.AI_ALIGNMENT_OUTPUT_BUCKET ||
    fallbackBucketName ||
    getDefaultStorageBucketName()
  );
}

function toIsoString(value) {
  if (!value) return null;
  if (typeof value?.toDate === "function") {
    return value.toDate().toISOString();
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === "string") {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
    return value;
  }
  return null;
}

function parseAiMappingOutput(rawText = "") {
  let candidate = String(rawText || "").trim();
  if (!candidate) {
    throw new Error("AI mapping output was empty.");
  }

  const fencedMatch = candidate.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fencedMatch?.[1]) {
    candidate = fencedMatch[1].trim();
  }

  try {
    return JSON.parse(candidate);
  } catch (parseError) {
    const objectMatch = candidate.match(/(\{[\s\S]*\})/);
    if (objectMatch?.[1]) {
      return JSON.parse(objectMatch[1]);
    }
    throw parseError;
  }
}

function compareStorageObjects(a, b) {
  const aTime = Date.parse(a.updatedAt || a.createdAt || "");
  const bTime = Date.parse(b.updatedAt || b.createdAt || "");

  if (!Number.isNaN(aTime) && !Number.isNaN(bTime) && aTime !== bTime) {
    return aTime - bTime;
  }

  return String(a.name || "").localeCompare(String(b.name || ""));
}

async function getLatestAiOutputsByStem(bucket, prefix, maxResults = 500) {
  const normalized = normalizePrefix(prefix);
  const [files] = await bucket.getFiles({
    prefix: normalized ? `${normalized}/` : undefined,
    autoPaginate: false,
    maxResults,
  });

  const latestByStem = new Map();

  for (const file of files) {
    const name = String(file.name || "");
    if (!name || !name.endsWith(".json")) continue;

    const metadata = file.metadata || {};
    const info = {
      file,
      name,
      updatedAt: metadata.updated || null,
      createdAt: metadata.timeCreated || null,
    };
    const stem = sanitizeReportStem(path.posix.basename(name, ".json"));
    const existing = latestByStem.get(stem);

    if (!existing || compareStorageObjects(info, existing) > 0) {
      latestByStem.set(stem, info);
    }
  }

  return latestByStem;
}

async function getAiOutputFilesByStem(bucket, prefix, reportStem, maxResults = 1000) {
  const normalized = normalizePrefix(prefix);
  const [files] = await bucket.getFiles({
    prefix: normalized ? `${normalized}/` : undefined,
    autoPaginate: false,
    maxResults,
  });

  return files.filter((file) => {
    const name = String(file.name || "");
    if (!name || !name.endsWith(".json")) return false;
    const stem = sanitizeReportStem(path.posix.basename(name, ".json"));
    return stem === reportStem;
  });
}

function getGcloudAccessToken() {
  const result = spawnSync("gcloud", ["auth", "print-access-token"], {
    encoding: "utf8",
  });

  if (result.status !== 0) {
    const details = result.stderr?.trim() || result.stdout?.trim() || "Unknown error";
    throw new Error(`gcloud auth print-access-token failed: ${details}`);
  }

  const token = result.stdout?.trim();
  if (!token) {
    throw new Error("gcloud auth print-access-token returned an empty token");
  }

  return token;
}

async function getMetadataAccessToken() {
  try {
    const response = await fetch(
      "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token",
      {
        headers: { "Metadata-Flavor": "Google" },
      },
    );

    if (!response.ok) {
      throw new Error(
        `Failed to fetch metadata token (HTTP ${response.status})`,
      );
    }

    const payload = await response.json();
    if (!payload?.access_token) {
      throw new Error("Metadata token response did not include access_token");
    }
    return payload.access_token;
  } catch (metadataError) {
    try {
      const credential = admin.credential.applicationDefault();
      const tokenResponse = await credential.getAccessToken();
      if (tokenResponse?.access_token) {
        return tokenResponse.access_token;
      }
    } catch (adcError) {
      if (!IS_FUNCTIONS_EMULATOR) {
        throw adcError;
      }
    }

    if (IS_FUNCTIONS_EMULATOR) {
      return getGcloudAccessToken();
    }

    throw metadataError;
  }
}

async function triggerAiAlignmentJob({ bucketName, storagePath, documentId }) {
  const projectId = getProjectId();
  if (!projectId) {
    throw new Error("Missing project id in function runtime environment");
  }

  const token = await getMetadataAccessToken();
  const jobUrl =
    `https://run.googleapis.com/v2/projects/${projectId}` +
    `/locations/${AI_ALIGNMENT_JOB_REGION}/jobs/${AI_ALIGNMENT_JOB_NAME}:run`;

  const outputBucket = process.env.AI_ALIGNMENT_OUTPUT_BUCKET || bucketName;
  const outputPrefix = normalizePrefix(AI_ALIGNMENT_OUTPUT_PREFIX);

  const envOverrides = [
    { name: "ADMIN_UPLOAD_BUCKET", value: bucketName },
    { name: "ADMIN_UPLOAD_PREFIX", value: normalizePrefix(AI_ALIGNMENT_INPUT_PREFIX) },
    { name: "GCS_OUTPUT_BUCKET", value: outputBucket },
    { name: "GCS_OUTPUT_PREFIX", value: outputPrefix },
  ];

  if (storagePath) {
    envOverrides.push({ name: "ADMIN_UPLOAD_TARGET_PATH", value: storagePath });
  }

  if (documentId) {
    envOverrides.push({ name: "ADMIN_UPLOAD_DOC_ID", value: documentId });
  }

  const response = await fetch(jobUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      overrides: {
        containerOverrides: [{ env: envOverrides }],
      },
    }),
  });

  if (!response.ok) {
    const details = await response.text();
    return {
      ok: false,
      statusCode: response.status,
      error: details || `Cloud Run Job trigger failed (HTTP ${response.status})`,
    };
  }

  const payload = await response.json();
  return {
    ok: true,
    operationName: payload?.name || null,
  };
}

async function triggerAiAlignmentRerunForRemainingUploads(bucketName) {
  const snapshot = await getDb()
    .collection("Admin_Uploads")
    .orderBy("uploaded_at", "desc")
    .limit(1)
    .get();

  if (snapshot.empty) {
    return {
      attempted: false,
      status: "skipped_no_remaining_uploads",
      operationName: null,
      error: null,
      remainingUploads: 0,
    };
  }

  let remainingUploads = 0;
  try {
    const aggregate = await getDb().collection("Admin_Uploads").count().get();
    remainingUploads = aggregate.data().count || snapshot.size;
  } catch (countError) {
    remainingUploads = snapshot.size;
  }

  const firstDoc = snapshot.docs[0];
  const firstData = firstDoc.data() || {};
  const sourceBucketName = firstData.bucket_name || bucketName || getDefaultStorageBucketName();

  try {
    const triggerResult = await triggerAiAlignmentJob({
      bucketName: sourceBucketName,
      storagePath: "",
      documentId: "",
    });

    if (triggerResult.ok) {
      return {
        attempted: true,
        status: "triggered",
        operationName: triggerResult.operationName,
        error: null,
        remainingUploads,
      };
    }

    return {
      attempted: true,
      status: "trigger_failed",
      operationName: null,
      error: triggerResult.error || "Unknown trigger error",
      remainingUploads,
    };
  } catch (triggerError) {
    return {
      attempted: true,
      status: "trigger_failed",
      operationName: null,
      error: triggerError?.message || "Unknown trigger error",
      remainingUploads,
    };
  }
}

async function writeAuditEntry({ action, collection, documentId, user, before, after }) {
  if (!user?.uid || !documentId) return;

  try {
    await getDb().collection("audit_log").add({
      timestamp: admin.firestore.FieldValue.serverTimestamp(),
      userId: user.uid,
      userEmail: user.email || null,
      action,
      collection,
      documentId,
      changes: {
        before: before || null,
        after: after || null,
      },
    });
  } catch (error) {
    console.error("Failed to write admin upload audit log:", error);
  }
}

async function deleteAdminUploadResources(documentSnapshot) {
  if (!documentSnapshot?.exists) {
    throw new Error("Admin upload not found.");
  }

  const data = documentSnapshot.data() || {};
  const id = documentSnapshot.id;
  const sourceBucketName = data.bucket_name || getDefaultStorageBucketName();
  const sourceBucket = sourceBucketName
    ? admin.storage().bucket(sourceBucketName)
    : getAdminUploadBucket();
  const storagePath = String(data.storage_path || "");
  const fallbackName = String(data.file_name || id);
  const baseName = path.posix.basename(storagePath || fallbackName);
  const reportStem = sanitizeReportStem(path.posix.parse(baseName).name);
  const outputBucketName = getAiOutputBucketName(sourceBucket.name);
  const outputBucket = outputBucketName
    ? admin.storage().bucket(outputBucketName)
    : admin.storage().bucket();
  const outputPrefix = normalizePrefix(AI_ALIGNMENT_OUTPUT_PREFIX);

  let deletedSourceObject = false;
  if (storagePath) {
    try {
      await sourceBucket.file(storagePath).delete({ ignoreNotFound: true });
      deletedSourceObject = true;
    } catch (deleteSourceError) {
      console.error("Error deleting admin upload source object:", deleteSourceError);
    }
  }

  const deletedOutputPaths = [];
  try {
    const outputFiles = await getAiOutputFilesByStem(
      outputBucket,
      outputPrefix,
      reportStem,
      2000,
    );

    await Promise.all(
      outputFiles.map(async (file) => {
        try {
          await file.delete({ ignoreNotFound: true });
          deletedOutputPaths.push(file.name);
        } catch (deleteOutputError) {
          console.error(`Error deleting AI output ${file.name}:`, deleteOutputError);
        }
      }),
    );
  } catch (listOutputError) {
    console.error("Error listing AI output files for deletion:", listOutputError);
  }

  await documentSnapshot.ref.delete();

  return {
    id,
    fileName: fallbackName,
    sourceBucketName: sourceBucket.name,
    deletedSourceObject,
    deletedSourcePath: storagePath || null,
    deletedOutputCount: deletedOutputPaths.length,
    deletedOutputPaths,
    originalDocument: { id, ...data },
  };
}

async function triggerLocalAiAlignmentJob({ fileName, fileBuffer }) {
  await fs.promises.mkdir(LOCAL_UPLOAD_ROOT, { recursive: true });
  await fs.promises.mkdir(LOCAL_AI_LOG_ROOT, { recursive: true });

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const runId = `${timestamp}_${crypto.randomBytes(4).toString("hex")}`;
  const safeName = sanitizeFileName(fileName);
  const localUploadPath = path.join(LOCAL_UPLOAD_ROOT, `${runId}_${safeName}`);
  const localLogPath = path.join(LOCAL_AI_LOG_ROOT, `${runId}.log`);

  await fs.promises.writeFile(localUploadPath, fileBuffer);
  await fs.promises.access(LOCAL_AI_SCRIPT, fs.constants.R_OK);

  const pythonCommand = fs.existsSync(LOCAL_VENV_PYTHON)
    ? LOCAL_VENV_PYTHON
    : "python3";

  const stdoutFd = fs.openSync(localLogPath, "a");
  const stderrFd = fs.openSync(localLogPath, "a");

  try {
    const child = spawn(pythonCommand, [LOCAL_AI_SCRIPT], {
      cwd: path.dirname(LOCAL_AI_SCRIPT),
      detached: true,
      stdio: ["ignore", stdoutFd, stderrFd],
      env: {
        ...process.env,
        LOCAL_UPLOAD_FILE: localUploadPath,
      },
    });

    child.unref();
  } finally {
    fs.closeSync(stdoutFd);
    fs.closeSync(stderrFd);
  }

  return {
    ok: true,
    operationName: runId,
    storagePath: localUploadPath,
    logPath: localLogPath,
  };
}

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

    const qs = await getDb()
      .collection("Courses_Objectives")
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

app.get("/courses", optionalAuth, async (req, res) => {
  try {
    const snapshot = await getDb().collection("Courses_Objectives").get();
    const data = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/objectives", optionalAuth, async (req, res) => {
  try {
    const snapshot = await getDb().collection("Courses_Objectives").get();
    const data = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/capte_standards_v2", optionalAuth, async (req, res) => {
  try {
    // Check cache first
    const cachedAll = standardCache.get("__all__");
    if (cachedAll) {
      return res.json(cachedAll);
    }

    const snapshot = await getDb().collection("Capte_Standards").get();
    const data = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));

    // Cache the results
    standardCache.set("__all__", data);

    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/client_mappings", optionalAuth, async (req, res) => {
  try {
    const snapshot = await getDb().collection("Client_Mappings").get();
    const data = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =====================================================
// CLIENT MAPPING CRUD OPERATIONS
// =====================================================

/**
 * Create a client mapping
 * @route POST /client_mappings
 * @access Private - requires admin role
 */
app.post(
  "/client_mappings",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  auditLog("create", "Client_Mappings"),
  async (req, res) => {
    try {
      const { CourseID, CourseName, Objectives = [] } = req.body;

      if (!CourseID) {
        return res.status(400).json({
          error: "Validation error",
          message: "CourseID is required",
        });
      }

      const mappingData = {
        CourseID,
        CourseName: CourseName || null,
        Objectives: Array.isArray(Objectives) ? Objectives : [],
        created_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
        created_by: req.user.email,
      };

      const docRef = await getDb()
        .collection("Client_Mappings")
        .add(mappingData);

      console.log(
        `✅ Client mapping created by ${req.user.email}: ${CourseID}`,
      );

      res.status(201).json({
        success: true,
        message: "Client mapping created successfully",
        mapping: { id: docRef.id, ...mappingData },
      });
    } catch (err) {
      console.error("Error creating client mapping:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

/**
 * Update a client mapping
 * @route PUT /client_mappings/:id
 * @access Private - requires admin role
 */
app.put(
  "/client_mappings/:id",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  auditLog("update", "Client_Mappings"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { CourseID, CourseName, Objectives } = req.body;

      const docRef = getDb().collection("Client_Mappings").doc(id);
      const doc = await docRef.get();

      if (!doc.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "Client mapping not found",
        });
      }

      const updateData = {
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_by: req.user.email,
      };

      if (CourseID !== undefined) updateData.CourseID = CourseID;
      if (CourseName !== undefined) updateData.CourseName = CourseName;
      if (Objectives !== undefined)
        updateData.Objectives = Array.isArray(Objectives) ? Objectives : [];

      await docRef.update(updateData);

      console.log(`✅ Client mapping updated by ${req.user.email}: ${id}`);

      res.json({
        success: true,
        message: "Client mapping updated successfully",
        mapping: { id, ...doc.data(), ...updateData },
      });
    } catch (err) {
      console.error("Error updating client mapping:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

/**
 * Delete a client mapping
 * @route DELETE /client_mappings/:id
 * @access Private - requires admin role
 */
app.delete(
  "/client_mappings/:id",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  auditLog("delete", "Client_Mappings"),
  async (req, res) => {
    try {
      const { id } = req.params;

      const docRef = getDb().collection("Client_Mappings").doc(id);
      const doc = await docRef.get();

      if (!doc.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "Client mapping not found",
        });
      }

      await docRef.delete();

      console.log(`✅ Client mapping deleted by ${req.user.email}: ${id}`);

      res.json({
        success: true,
        message: "Client mapping deleted successfully",
      });
    } catch (err) {
      console.error("Error deleting client mapping:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

// =====================================================
// COURSE CRUD OPERATIONS
// =====================================================

/**
 * Create a new course
 * @route POST /courses
 * @access Private - requires admin role
 */
app.post(
  "/courses",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  auditLog("create", "Courses_Objectives"),
  async (req, res) => {
    try {
      const { code, name, semester, year, objectives = [] } = req.body;

      if (!code || !name) {
        return res.status(400).json({
          error: "Validation error",
          message: "Course code and name are required",
        });
      }

      const courseData = {
        code,
        name,
        semester: semester || null,
        year: year || null,
        objectives: Array.isArray(objectives) ? objectives : [],
        created_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
        created_by: req.user.email,
      };

      const docRef = await getDb()
        .collection("Courses_Objectives")
        .add(courseData);

      console.log(`✅ Course created by ${req.user.email}: ${code} - ${name}`);

      res.status(201).json({
        success: true,
        message: "Course created successfully",
        course: { id: docRef.id, ...courseData },
      });
    } catch (err) {
      console.error("Error creating course:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

/**
 * Update a course
 * @route PUT /courses/:id
 * @access Private - requires admin role
 */
app.put(
  "/courses/:id",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  auditLog("update", "Courses_Objectives"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { code, name, semester, year, objectives } = req.body;

      const docRef = getDb().collection("Courses_Objectives").doc(id);
      const doc = await docRef.get();

      if (!doc.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "Course not found",
        });
      }

      const updateData = {
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_by: req.user.email,
      };

      if (code !== undefined) updateData.code = code;
      if (name !== undefined) updateData.name = name;
      if (semester !== undefined) updateData.semester = semester;
      if (year !== undefined) updateData.year = year;
      if (objectives !== undefined) updateData.objectives = objectives;

      await docRef.update(updateData);

      console.log(`✅ Course updated by ${req.user.email}: ${id}`);

      res.json({
        success: true,
        message: "Course updated successfully",
        course: { id, ...doc.data(), ...updateData },
      });
    } catch (err) {
      console.error("Error updating course:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

/**
 * Delete a course
 * @route DELETE /courses/:id
 * @access Private - requires admin role
 */
app.delete(
  "/courses/:id",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  auditLog("delete", "Courses_Objectives"),
  async (req, res) => {
    try {
      const { id } = req.params;

      const docRef = getDb().collection("Courses_Objectives").doc(id);
      const doc = await docRef.get();

      if (!doc.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "Course not found",
        });
      }

      const courseData = doc.data();
      await docRef.delete();

      console.log(
        `✅ Course deleted by ${req.user.email}: ${id} (${courseData.code})`,
      );

      res.json({
        success: true,
        message: `Course "${courseData.code} - ${courseData.name}" deleted successfully`,
      });
    } catch (err) {
      console.error("Error deleting course:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

// =====================================================
// OBJECTIVE CRUD OPERATIONS
// =====================================================

/**
 * Create a new objective
 * @route POST /objectives
 * @access Private - requires admin role
 */
app.post(
  "/objectives",
  verifyToken,
  requireRole("admin"),
  auditLog("create", "Courses_Objectives"),
  async (req, res) => {
    try {
      const { objective_number, objective_text, course_id } = req.body;

      if (!objective_text) {
        return res.status(400).json({
          error: "Validation error",
          message: "Objective text is required",
        });
      }

      const objectiveData = {
        objective_number: objective_number || null,
        objective_text,
        course_id: course_id || null,
        imported_at: admin.firestore.FieldValue.serverTimestamp(),
        created_by: req.user.email,
      };

      const docRef = await getDb()
        .collection("Courses_Objectives")
        .add(objectiveData);
      // Fetches courses + standards from API, normalizes Objectives arrays
      // (handles both array and object shapes from Firestore), and timestamps the load
      // If course_id is provided, add this objective to the course's objectives array
      if (course_id) {
        const courseRef = getDb()
          .collection("Courses_Objectives")
          .doc(course_id);
        await courseRef.update({
          objectives: admin.firestore.FieldValue.arrayUnion(docRef.id),
          updated_at: admin.firestore.FieldValue.serverTimestamp(),
          updated_by: req.user.email,
        });
        console.log(`✅ Added objective ${docRef.id} to course ${course_id}`);
      }

      // Clear cache
      objectiveCache.clear();

      console.log(`✅ Objective created by ${req.user.email}: ${docRef.id}`);

      res.status(201).json({
        success: true,
        message: "Objective created successfully",
        objective: { id: docRef.id, ...objectiveData },
      });
    } catch (err) {
      console.error("Error creating objective:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

/**
 * Update an objective
 * @route PUT /objectives/:id
 * @access Private - requires admin role
 */
app.put(
  "/objectives/:id",
  verifyToken,
  requireRole("admin"),
  auditLog("update", "Courses_Objectives"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { objective_number, objective_text } = req.body;

      const docRef = getDb().collection("Courses_Objectives").doc(id);
      const doc = await docRef.get();

      if (!doc.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "Objective not found",
        });
      }

      const updateData = {
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_by: req.user.email,
      };

      if (objective_number !== undefined)
        updateData.objective_number = objective_number;
      if (objective_text !== undefined)
        updateData.objective_text = objective_text;

      await docRef.update(updateData);

      // Clear cache for this objective
      objectiveCache.delete(id);

      console.log(`✅ Objective updated by ${req.user.email}: ${id}`);

      res.json({
        success: true,
        message: "Objective updated successfully",
        objective: { id, ...doc.data(), ...updateData },
      });
    } catch (err) {
      console.error("Error updating objective:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

/**
 * Delete an objective
 * @route DELETE /objectives/:id
 * @access Private - requires admin role
 */
app.delete(
  "/objectives/:id",
  verifyToken,
  requireRole("admin"),
  auditLog("delete", "Courses_Objectives"),
  async (req, res) => {
    try {
      const { id } = req.params;

      const docRef = getDb().collection("Courses_Objectives").doc(id);
      const doc = await docRef.get();

      if (!doc.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "Objective not found",
        });
      }

      const objectiveData = doc.data();
      const course_id = objectiveData.course_id;

      await docRef.delete();

      // If this objective was linked to a course, remove it from the course's objectives array
      if (course_id) {
        const courseRef = getDb()
          .collection("Courses_Objectives")
          .doc(course_id);
        await courseRef.update({
          objectives: admin.firestore.FieldValue.arrayRemove(id),
          updated_at: admin.firestore.FieldValue.serverTimestamp(),
          updated_by: req.user.email,
        });
        console.log(`✅ Removed objective ${id} from course ${course_id}`);
      }

      // Clear cache
      objectiveCache.delete(id);

      console.log(`✅ Objective deleted by ${req.user.email}: ${id}`);

      res.json({
        success: true,
        message: "Objective deleted successfully",
      });
    } catch (err) {
      console.error("Error deleting objective:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

// =====================================================
// CAPTE STANDARDS CRUD OPERATIONS
// =====================================================

/**
 * Create a new CAPTE standard
 * @route POST /capte_standards_v2
 * @access Private - requires admin role
 */
app.post(
  "/capte_standards_v2",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  auditLog("create", "Capte_Standards"),
  async (req, res) => {
    try {
      const { objective_code, objective_text, year } = req.body;

      if (!objective_code || !objective_text) {
        return res.status(400).json({
          error: "Validation error",
          message: "Objective code and objective text are required",
        });
      }

      const standardData = {
        objective_code,
        objective_text,
        year: year || null,
        imported_at: admin.firestore.FieldValue.serverTimestamp(),
        created_by: req.user.email,
      };

      const docRef = await getDb()
        .collection("Capte_Standards")
        .add(standardData);

      // Clear cache
      standardCache.clear();

      console.log(
        `✅ CAPTE Standard created by ${req.user.email}: ${objective_code}`,
      );

      res.status(201).json({
        success: true,
        message: "CAPTE Standard created successfully",
        standard: { id: docRef.id, ...standardData },
      });
    } catch (err) {
      console.error("Error creating CAPTE standard:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

/**
 * Update a CAPTE standard
 * @route PUT /capte_standards_v2/:id
 * @access Private - requires admin role
 */
app.put(
  "/capte_standards_v2/:id",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  auditLog("update", "Capte_Standards"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { objective_code, objective_text, year } = req.body;

      const docRef = getDb().collection("Capte_Standards").doc(id);
      const doc = await docRef.get();

      if (!doc.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "CAPTE Standard not found",
        });
      }

      const updateData = {
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_by: req.user.email,
      };

      if (objective_code !== undefined)
        updateData.objective_code = objective_code;
      if (objective_text !== undefined)
        updateData.objective_text = objective_text;
      if (year !== undefined) updateData.year = year;

      await docRef.update(updateData);

      // Clear cache
      standardCache.clear();

      console.log(`✅ CAPTE Standard updated by ${req.user.email}: ${id}`);

      res.json({
        success: true,
        message: "CAPTE Standard updated successfully",
        standard: { id, ...doc.data(), ...updateData },
      });
    } catch (err) {
      console.error("Error updating CAPTE standard:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

/**
 * Delete a CAPTE standard
 * @route DELETE /capte_standards_v2/:id
 * @access Private - requires admin role
 */
app.delete(
  "/capte_standards_v2/:id",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  auditLog("delete", "Capte_Standards"),
  async (req, res) => {
    try {
      const { id } = req.params;

      const docRef = getDb().collection("Capte_Standards").doc(id);
      const doc = await docRef.get();

      if (!doc.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "CAPTE Standard not found",
        });
      }

      const standardData = doc.data();
      await docRef.delete();

      // Clear cache
      standardCache.clear();

      console.log(
        `✅ CAPTE Standard deleted by ${req.user.email}: ${id} (${standardData.objective_code})`,
      );

      res.json({
        success: true,
        message: `CAPTE Standard "${standardData.objective_code}" deleted successfully`,
      });
    } catch (err) {
      console.error("Error deleting CAPTE standard:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

app.get("/course_objectives", optionalAuth, async (req, res) => {
  try {
    const snapshot = await getDb().collection("Courses_Objectives").get();
    const data = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
const GEMINI = defineSecret("GEMINI");


// Callable Cloud Function
export const runAiMapping = functions.runWith({ secrets: [GEMINI] }).https.onCall(async (data, context) => {
    if (!context.auth) {
      throw new functions.https.HttpsError(
        "unauthenticated",
        "Authentication required"
      );
    }

    const genAI = new GoogleGenerativeAI(process.env.GEMINI);


  const { objectiveId } = data;
  if (!objectiveId) {
    throw new functions.https.HttpsError(
      "invalid-argument",
      "objectiveId is required",
    );
  }

  // Fetch the objective
  const objSnap = await getDb()
    .collection("Courses_Objectives")
    .doc(objectiveId)
    .get();
  if (!objSnap.exists) {
    throw new functions.https.HttpsError("not-found", "Objective not found");
  }
  const objective = objSnap.data();

  // Guard: do not overwrite human-finalized mappings
  const finalSnap = await getDb()
    .collection("Finalized_Mappings")
    .doc(objectiveId)
    .get();
  if (finalSnap.exists && finalSnap.data().source === "human") {
    return { skipped: true };
  }

  // Run Gemini AI mapping
  const aiResult = await runGeminiMapping(objective.text);

  // Save AI output to Firestore
  await getDb()
    .collection("AI_Mappings")
    .doc(objectiveId)
    .set({
      ...aiResult,
      generatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });

  return { success: true };
});

// Helper function: Gemini call
async function runGeminiMapping(objectiveText) {
  const model = genAI.getGenerativeModel({
    model: "gemini-2.5-pro",
  });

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
  try {
    parsed = JSON.parse(responseText);
  } catch (e) {
    console.error("Gemini raw output:", responseText);
    throw new Error("Gemini returned invalid JSON");
  }

  return {
    standardId: parsed.standardId,
    confidence: parsed.confidence,
    rationale: parsed.rationale,
    model: "gemini-2.5-pro",
    promptVersion: "v1",
  };
}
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
    const userDocs = await getDb().collection("users").get();
    const statusMap = {};
    userDocs.forEach((doc) => {
      const data = doc.data();
      statusMap[doc.id] = data.status || "active"; // Default to active
    });

    const users = listUsersResult.users.map((user) => {
      // Apply allowlist logic: allowlisted admins always show as admin
      let role = user.customClaims?.role || "viewer";
      if (isAllowlistedAdmin(user.email)) {
        role = "admin";
      }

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
 * Get recent AI mapping reports for admin-uploaded syllabi.
 * @route GET /admin/ai-mappings
 * @access Private - requires admin role
 */
app.get("/admin/ai-mappings", verifyToken, requireRole("admin"), async (req, res) => {
  try {
    const rawLimit = Array.isArray(req.query.limit)
      ? req.query.limit[0]
      : req.query.limit;
    const parsedLimit = Number.parseInt(String(rawLimit || "10"), 10);
    const limit = Number.isFinite(parsedLimit)
      ? Math.min(Math.max(parsedLimit, 1), 25)
      : 10;

    const uploadsSnapshot = await getDb()
      .collection("Admin_Uploads")
      .orderBy("uploaded_at", "desc")
      .limit(limit)
      .get();

    const uploadDocs = uploadsSnapshot.docs;
    const uploadBucketName =
      uploadDocs.find((doc) => doc.data()?.bucket_name)?.data()?.bucket_name || "";
    const outputBucketName = getAiOutputBucketName(uploadBucketName);
    const outputPrefix = normalizePrefix(AI_ALIGNMENT_OUTPUT_PREFIX);

    let outputWarning = null;
    let latestOutputsByStem = new Map();

    if (outputBucketName) {
      try {
        latestOutputsByStem = await getLatestAiOutputsByStem(
          admin.storage().bucket(outputBucketName),
          outputPrefix,
          Math.max(limit * 25, 250),
        );
      } catch (outputError) {
        outputWarning =
          outputError?.message ||
          "Unable to load AI mapping outputs from Cloud Storage.";
        console.error("Error loading AI mapping output files:", outputError);
      }
    }

    const uploads = await Promise.all(
      uploadDocs.map(async (doc) => {
        const data = doc.data() || {};
        const storagePath = String(data.storage_path || "");
        const fallbackName = String(data.file_name || "");
        const baseName = path.posix.basename(storagePath || fallbackName);
        const reportStem = sanitizeReportStem(path.posix.parse(baseName).name);
        const outputFileInfo = latestOutputsByStem.get(reportStem) || null;

        let report = null;
        let reportError = null;

        if (outputFileInfo?.file) {
          try {
            const [buffer] = await outputFileInfo.file.download();
            report = parseAiMappingOutput(buffer.toString("utf8"));
          } catch (parseError) {
            reportError =
              parseError?.message || "Unable to parse AI mapping output JSON.";
          }
        }

        return {
          id: doc.id,
          fileName: fallbackName || baseName || doc.id,
          fileExtension: data.file_extension || null,
          mimeType: data.mime_type || null,
          sizeBytes: data.size_bytes || null,
          uploadedAt: toIsoString(data.uploaded_at),
          uploadedByEmail: data.uploaded_by_email || null,
          uploadedByUid: data.uploaded_by_uid || null,
          storagePath: storagePath || null,
          uploadBucketName: data.bucket_name || uploadBucketName || null,
          analysisStatus: data.analysis_status || "unknown",
          analysisOperationName: data.analysis_operation_name || null,
          analysisError: data.analysis_error || null,
          analysisUpdatedAt: toIsoString(data.analysis_updated_at),
          outputPath: outputFileInfo?.name || null,
          outputUpdatedAt: toIsoString(outputFileInfo?.updatedAt || outputFileInfo?.createdAt),
          reportError,
          matchedCount: Array.isArray(report?.matched_standards)
            ? report.matched_standards.length
            : 0,
          report,
        };
      }),
    );

    const latestReport = uploads.find((upload) => upload.report);

    res.json({
      success: true,
      latestReportId: latestReport?.id || null,
      outputBucketName: outputBucketName || null,
      outputPrefix,
      outputWarning,
      uploads,
    });
  } catch (error) {
    console.error("Error loading AI mapping reports:", error);
    res.status(500).json({
      error: "Failed to load AI mapping reports",
      message:
        error?.message || "Unable to load AI mapping reports at this time.",
    });
  }
});

/**
 * Delete an admin-uploaded syllabus, its Firestore record, and its AI output files.
 * Then rerun AI analysis for remaining uploads, if any.
 * @route DELETE /admin/uploads/:id
 * @access Private - requires admin role
 */
app.delete(
  "/admin/uploads/:id",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const documentRef = getDb().collection("Admin_Uploads").doc(id);
      const documentSnapshot = await documentRef.get();

      if (!documentSnapshot.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "Admin upload not found.",
        });
      }

      const deletion = await deleteAdminUploadResources(documentSnapshot);
      await writeAuditEntry({
        action: "delete",
        collection: "Admin_Uploads",
        documentId: deletion.id,
        user: req.user,
        before: deletion.originalDocument,
        after: null,
      });

      const rerun = await triggerAiAlignmentRerunForRemainingUploads(
        deletion.sourceBucketName,
      );

      res.json({
        success: true,
        id: deletion.id,
        deletedSourceObject: deletion.deletedSourceObject,
        deletedSourcePath: deletion.deletedSourcePath,
        deletedOutputCount: deletion.deletedOutputCount,
        deletedOutputPaths: deletion.deletedOutputPaths,
        rerun,
        message: "Admin upload deleted successfully.",
      });
    } catch (error) {
      console.error("Error deleting admin upload:", error);
      res.status(500).json({
        error: "Delete failed",
        message: error?.message || "Unable to delete admin upload.",
      });
    }
  },
);

/**
 * Batch delete admin-uploaded syllabi and rerun analysis once for the remaining uploads.
 * @route POST /admin/uploads/batch-delete
 * @access Private - requires admin role
 */
app.post(
  "/admin/uploads/batch-delete",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  async (req, res) => {
    try {
      const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
      const ids = Array.from(
        new Set(
          rawIds
            .map((value) => String(value || "").trim())
            .filter(Boolean),
        ),
      );

      if (ids.length === 0) {
        return res.status(400).json({
          error: "Validation error",
          message: "ids must contain at least one admin upload id.",
        });
      }

      if (ids.length > 25) {
        return res.status(400).json({
          error: "Validation error",
          message: "Batch delete supports up to 25 uploads at once.",
        });
      }

      const deletedIds = [];
      const deletedFiles = [];
      const deletedOutputPaths = [];
      const notFoundIds = [];
      let rerunBucketName = "";

      for (const id of ids) {
        const documentSnapshot = await getDb().collection("Admin_Uploads").doc(id).get();
        if (!documentSnapshot.exists) {
          notFoundIds.push(id);
          continue;
        }

        const deletion = await deleteAdminUploadResources(documentSnapshot);
        rerunBucketName = rerunBucketName || deletion.sourceBucketName;
        deletedIds.push(deletion.id);
        deletedFiles.push({
          id: deletion.id,
          fileName: deletion.fileName,
          deletedSourcePath: deletion.deletedSourcePath,
          deletedOutputCount: deletion.deletedOutputCount,
        });
        deletedOutputPaths.push(...deletion.deletedOutputPaths);

        await writeAuditEntry({
          action: "delete",
          collection: "Admin_Uploads",
          documentId: deletion.id,
          user: req.user,
          before: deletion.originalDocument,
          after: null,
        });
      }

      if (deletedIds.length === 0) {
        return res.status(404).json({
          error: "Not found",
          message: "None of the requested admin uploads were found.",
          notFoundIds,
        });
      }

      const rerun = await triggerAiAlignmentRerunForRemainingUploads(rerunBucketName);

      res.json({
        success: true,
        deletedCount: deletedIds.length,
        deletedIds,
        deletedFiles,
        deletedOutputCount: deletedOutputPaths.length,
        deletedOutputPaths,
        notFoundIds,
        rerun,
        message: "Admin uploads deleted successfully.",
      });
    } catch (error) {
      console.error("Error batch deleting admin uploads:", error);
      res.status(500).json({
        error: "Batch delete failed",
        message: error?.message || "Unable to batch delete admin uploads.",
      });
    }
  },
);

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

      await getDb().collection("users").doc(uid).set(userDoc, { merge: true });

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

      console.log(`✅ User deleted by ${req.user.email}: ${user.email}`);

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
      displayName: user.email?.split("@")[0] || "User",
      role: user.role || "viewer",
      isAllowlistedAdmin: isAllowlisted,
      emailVerified: user.email_verified || false,
    });
  } catch (error) {
    console.error("Error in /auth/me:", error);
    res.status(500).json({ error: "Failed to fetch user profile" });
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

/**
 * Upload admin documents (PDF/DOC/DOCX) to Cloud Storage.
 * @route POST /admin/uploads
 * @access Private - Admin only
 */
app.post(
  "/admin/uploads",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  auditLog("create", "Admin_Uploads"),
  async (req, res) => {
    try {
      const { fileName, mimeType, fileContentBase64 } = req.body || {};

      if (!fileName || !fileContentBase64) {
        return res.status(400).json({
          error: "Validation error",
          message: "fileName and fileContentBase64 are required.",
        });
      }

      const extension = getFileExtension(fileName);
      if (!ALLOWED_ADMIN_UPLOAD_EXTENSIONS.has(extension)) {
        return res.status(400).json({
          error: "Validation error",
          message: "Only PDF, DOC, and DOCX files are allowed.",
        });
      }

      let fileBuffer;
      try {
        fileBuffer = Buffer.from(fileContentBase64, "base64");
      } catch (error) {
        return res.status(400).json({
          error: "Validation error",
          message: "Invalid base64 file payload.",
        });
      }

      if (!fileBuffer || fileBuffer.length === 0) {
        return res.status(400).json({
          error: "Validation error",
          message: "Uploaded file is empty.",
        });
      }

      if (fileBuffer.length > MAX_ADMIN_UPLOAD_BYTES) {
        return res.status(413).json({
          error: "Payload too large",
          message: "Maximum upload size is 10MB per file.",
        });
      }

      if (IS_LOCAL_UPLOAD_MODE) {
        let analysis = {
          status: "queued_local",
          operationName: null,
          error: null,
          logPath: null,
        };

        try {
          const triggerResult = await triggerLocalAiAlignmentJob({
            fileName,
            fileBuffer,
          });
          analysis = {
            status: "triggered_local",
            operationName: triggerResult.operationName,
            error: null,
            logPath: triggerResult.logPath,
          };

          return res.status(201).json({
            success: true,
            id: triggerResult.operationName,
            storagePath: triggerResult.storagePath,
            bucket: "local-filesystem",
            sizeBytes: fileBuffer.length,
            analysis,
          });
        } catch (triggerError) {
          console.error("Error triggering local admin upload analysis:", triggerError);
          return res.status(500).json({
            error: "Upload failed",
            message: triggerError?.message || "Unable to start local analysis.",
          });
        }
      }

      const bucket = getAdminUploadBucket();
      const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
      const randomSuffix = Math.random().toString(36).slice(2, 10);
      const safeName = sanitizeFileName(fileName);
      const inputPrefix = normalizePrefix(AI_ALIGNMENT_INPUT_PREFIX);
      const storagePath = `${inputPrefix}/${timestamp}_${randomSuffix}_${safeName}`;

      await bucket.file(storagePath).save(fileBuffer, {
        resumable: false,
        contentType: mimeType || "application/octet-stream",
        metadata: {
          metadata: {
            originalFileName: fileName,
            uploadedByUid: req.user.uid,
            uploadedByEmail: req.user.email || "",
          },
        },
      });

      const documentRef = await getDb().collection("Admin_Uploads").add({
        file_name: fileName,
        file_extension: extension,
        mime_type: mimeType || null,
        size_bytes: fileBuffer.length,
        storage_path: storagePath,
        bucket_name: bucket.name,
        uploaded_by_uid: req.user.uid,
        uploaded_by_email: req.user.email || null,
        uploaded_at: admin.firestore.FieldValue.serverTimestamp(),
        analysis_status: "queued",
      });

      let analysis = {
        status: "queued",
        operationName: null,
        error: null,
      };

      try {
        const triggerResult = await triggerAiAlignmentJob({
          bucketName: bucket.name,
          storagePath,
          documentId: documentRef.id,
        });

        if (triggerResult.ok) {
          analysis = {
            status: "triggered",
            operationName: triggerResult.operationName,
            error: null,
          };
        } else {
          analysis = {
            status: "trigger_failed",
            operationName: null,
            error: triggerResult.error || "Unknown trigger error",
          };
        }
      } catch (triggerError) {
        analysis = {
          status: "trigger_failed",
          operationName: null,
          error: triggerError?.message || "Unknown trigger error",
        };
      }

      await documentRef.set(
        {
          analysis_status: analysis.status,
          analysis_operation_name: analysis.operationName || null,
          analysis_error: analysis.error || null,
          analysis_updated_at: admin.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true },
      );

      res.status(201).json({
        success: true,
        id: documentRef.id,
        storagePath,
        bucket: bucket.name,
        sizeBytes: fileBuffer.length,
        analysis,
      });
    } catch (error) {
      console.error("Error uploading admin file:", error);
      res.status(500).json({
        error: "Upload failed",
        message: "Unable to upload file. Please try again.",
      });
    }
  },
);

export const api = functions.runWith({ secrets: ["GEMINI"] }).https.onRequest(app);
