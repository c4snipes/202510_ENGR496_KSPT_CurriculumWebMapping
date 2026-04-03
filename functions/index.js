import * as functions from "firebase-functions/v1";
import express from "express";
import cors from "cors";
import admin from "firebase-admin";
import { createHash, randomBytes } from "crypto";
import fs from "fs";
import path from "path";
import { spawn, spawnSync } from "child_process";
import { fileURLToPath } from "url";
import { inflateRawSync, inflateSync } from "zlib";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { defineSecret } from "firebase-functions/params";
import authRouter from "./auth.js";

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
app.use(cors({
	origin: true,
	methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
	allowedHeaders: ['Content-Type', 'Authorization']
}));
app.options('*', cors());
app.use(express.json({ limit: "20mb" }));

// Apply rate limiting to all API routes
app.use("/", apiRateLimit);
app.use("/", authRouter);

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
const GEMINI = defineSecret("GEMINI");
let _pdfParse = null;
async function getPdfParse() {
  if (_pdfParse) return _pdfParse;
  const mod = await import("pdf-parse");
  _pdfParse = mod?.default || mod;
  return _pdfParse;
}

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
  const runId = `${timestamp}_${randomBytes(4).toString("hex")}`;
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

function decodePdfString(value) {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }

    const next = value[i + 1];
    if (next === undefined) break;

    if (/[0-7]/.test(next)) {
      let oct = next;
      if (/[0-7]/.test(value[i + 2] || "")) oct += value[i + 2];
      if (/[0-7]/.test(value[i + 3] || "")) oct += value[i + 3];
      out += String.fromCharCode(Number.parseInt(oct, 8));
      i += oct.length;
      continue;
    }

    const escapes = {
      n: "\n",
      r: "\r",
      t: "\t",
      b: "\b",
      f: "\f",
      "(": "(",
      ")": ")",
      "\\": "\\",
    };
    out += escapes[next] ?? next;
    i += 1;
  }
  return out;
}

function decodePdfHexString(value) {
  const clean = String(value || "").replace(/\s+/g, "");
  if (!clean) return "";

  const even = clean.length % 2 === 0 ? clean : `${clean}0`;
  let out = "";

  for (let i = 0; i < even.length; i += 2) {
    const byte = Number.parseInt(even.slice(i, i + 2), 16);
    if (!Number.isNaN(byte)) out += String.fromCharCode(byte);
  }
  return out;
}

function parseUnicodeCodepoints(hexText) {
  const clean = String(hexText || "").replace(/\s+/g, "");
  if (!clean) return "";

  let out = "";
  for (let i = 0; i + 4 <= clean.length; i += 4) {
    const codepoint = Number.parseInt(clean.slice(i, i + 4), 16);
    if (!Number.isNaN(codepoint)) {
      out += String.fromCodePoint(codepoint);
    }
  }
  return out;
}

function buildToUnicodeMapFromCMap(cmapText) {
  const map = new Map();
  const source = String(cmapText || "");
  if (!source) return map;

  const bfcharBlockRegex = /\bbeginbfchar\b([\s\S]*?)\bendbfchar\b/g;
  let bfcharBlock;
  while ((bfcharBlock = bfcharBlockRegex.exec(source)) !== null) {
    const body = bfcharBlock[1] || "";
    const pairRegex = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
    let pair;
    while ((pair = pairRegex.exec(body)) !== null) {
      const src = String(pair[1] || "").toUpperCase();
      const dst = parseUnicodeCodepoints(pair[2]);
      if (src && dst) map.set(src, dst);
    }
  }

  const bfrangeBlockRegex = /\bbeginbfrange\b([\s\S]*?)\bendbfrange\b/g;
  let bfrangeBlock;
  while ((bfrangeBlock = bfrangeBlockRegex.exec(source)) !== null) {
    const body = bfrangeBlock[1] || "";

    const directRangeRegex =
      /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
    let directRange;
    while ((directRange = directRangeRegex.exec(body)) !== null) {
      const startHex = String(directRange[1] || "").toUpperCase();
      const endHex = String(directRange[2] || "").toUpperCase();
      const baseHex = String(directRange[3] || "").toUpperCase();

      const start = Number.parseInt(startHex, 16);
      const end = Number.parseInt(endHex, 16);
      const base = Number.parseInt(baseHex, 16);
      const width = startHex.length;

      if (Number.isNaN(start) || Number.isNaN(end) || Number.isNaN(base) || end < start) {
        continue;
      }

      for (let i = 0; i <= end - start; i += 1) {
        const src = (start + i).toString(16).toUpperCase().padStart(width, "0");
        const dst = String.fromCodePoint(base + i);
        map.set(src, dst);
      }
    }

    const arrayRangeRegex =
      /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*\[([\s\S]*?)\]/g;
    let arrayRange;
    while ((arrayRange = arrayRangeRegex.exec(body)) !== null) {
      const startHex = String(arrayRange[1] || "").toUpperCase();
      const endHex = String(arrayRange[2] || "").toUpperCase();
      const arrBody = String(arrayRange[3] || "");

      const start = Number.parseInt(startHex, 16);
      const end = Number.parseInt(endHex, 16);
      const width = startHex.length;
      if (Number.isNaN(start) || Number.isNaN(end) || end < start) continue;

      const dstCodes = arrBody.match(/<([0-9A-Fa-f]+)>/g) || [];
      for (let i = 0; i < dstCodes.length && start + i <= end; i += 1) {
        const src = (start + i).toString(16).toUpperCase().padStart(width, "0");
        const rawDst = dstCodes[i].slice(1, -1);
        const dst = parseUnicodeCodepoints(rawDst);
        if (dst) map.set(src, dst);
      }
    }
  }

  return map;
}

function decodePdfHexStringWithMap(value, unicodeMap) {
  const clean = String(value || "").replace(/\s+/g, "").toUpperCase();
  if (!clean) return "";
  const keyLengths = unicodeMap ?
    Array.from(new Set(Array.from(unicodeMap.keys()).map((k) => k.length)))
      .filter((n) => n > 0)
      .sort((a, b) => b - a) :
    [4, 2];

  let out = "";
  let i = 0;
  while (i < clean.length) {
    let mapped = false;
    for (const width of keyLengths) {
      const candidate = clean.slice(i, i + width);
      if (candidate.length === width && unicodeMap?.has(candidate)) {
        out += unicodeMap.get(candidate);
        i += width;
        mapped = true;
        break;
      }
    }
    if (mapped) continue;

    const chunk4 = clean.slice(i, i + 4);
    const chunk2 = clean.slice(i, i + 2);

    if (chunk4.length === 4) {
      const cp = Number.parseInt(chunk4, 16);
      if (!Number.isNaN(cp)) {
        out += String.fromCodePoint(cp);
        i += 4;
        continue;
      }
    }

    const cp = Number.parseInt(chunk2, 16);
    if (!Number.isNaN(cp)) out += String.fromCharCode(cp);
    i += 2;
  }

  return out;
}

async function extractPdfTextWithPdfParse(pdfBuffer) {
  const parse = await getPdfParse();
  const parsed = await parse(pdfBuffer);
  return String(parsed?.text || "");
}

function scoreExtractedTextReadability(rows) {
  const sampleText = rows
    .slice(0, 25)
    .map((row) => String(row?.objective_text || ""))
    .join(" ");
  const total = sampleText.length;
  if (!total) return { score: 0, total: 0 };

  const lettersDigits = (sampleText.match(/[A-Za-z0-9]/g) || []).length;
  const controlChars = (sampleText.match(/[\x00-\x08\x0E-\x1F\x7F]/g) || []).length;
  const punctuation = (sampleText.match(/[^\w\s]/g) || []).length;

  const score =
    lettersDigits / total -
    punctuation / total * 0.35 -
    controlChars / total * 1.5;
  return { score, total };
}

function extractTextFromPdfOperators(source, unicodeMap) {
  const output = [];
  const textBlocks = source.match(/BT[\s\S]*?ET/g) || [];

  for (const block of textBlocks) {
    const scalarMatches =
      block.match(/\((?:\\.|[^\\)])*\)\s*(?:Tj|')/g) || [];
    for (const match of scalarMatches) {
      const literal = match.match(/\(([\s\S]*)\)\s*(?:Tj|')/)?.[1] || "";
      output.push(decodePdfString(literal));
    }

    const hexScalarMatches = block.match(/<([0-9A-Fa-f\s]+)>\s*(?:Tj|')/g) || [];
    for (const match of hexScalarMatches) {
      const hex = match.match(/<([0-9A-Fa-f\s]+)>\s*(?:Tj|')/)?.[1] || "";
      output.push(decodePdfHexStringWithMap(hex, unicodeMap) || decodePdfHexString(hex));
    }

    const arrayMatches = block.match(/\[(.*?)\]\s*(?:TJ|")/gs) || [];
    for (const match of arrayMatches) {
      const content = match.match(/\[(.*?)\]\s*(?:TJ|")/s)?.[1] || "";
      const parts = content.match(/\((?:\\.|[^\\)])*\)|<([0-9A-Fa-f\s]+)>/g) || [];
      for (const part of parts) {
        if (part.startsWith("(")) {
          output.push(decodePdfString(part.slice(1, -1)));
        } else if (part.startsWith("<")) {
          const hex = part.slice(1, -1);
          output.push(decodePdfHexStringWithMap(hex, unicodeMap) || decodePdfHexString(hex));
        }
      }
    }
  }

  return output.join("\n");
}

function extractPdfText(pdfBuffer) {
  const raw = pdfBuffer.toString("latin1");
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  const extracted = [];
  const decodedStreams = [];
  let match;

  while ((match = streamRegex.exec(raw)) !== null) {
    const streamRaw = match[1];
    const streamBuffer = Buffer.from(streamRaw, "latin1");

    let decoded = streamRaw;
    try {
      decoded = inflateSync(streamBuffer).toString("latin1");
    } catch {
      try {
        decoded = inflateRawSync(streamBuffer).toString("latin1");
      } catch {
        decoded = streamRaw;
      }
    }

    decodedStreams.push(decoded);
  }

  const unicodeMap = new Map();
  for (const decoded of decodedStreams) {
    if (!decoded.includes("begincmap")) continue;
    const cmap = buildToUnicodeMapFromCMap(decoded);
    for (const [k, v] of cmap.entries()) {
      unicodeMap.set(k, v);
    }
  }

  for (const decoded of decodedStreams) {
    const text = extractTextFromPdfOperators(decoded, unicodeMap);
    if (text.trim()) extracted.push(text);
  }

  if (extracted.length === 0) {
    const fallback = extractTextFromPdfOperators(raw, unicodeMap);
    if (fallback.trim()) extracted.push(fallback);
  }

  return extracted.join("\n");
}

function parseCapteStandardsFromText(pdfText) {
  const standardsData = {};
  const standardPattern = /^\s*(?<code>\d+[A-Z]+[\w.]*)\s+(?<text>.*)$/;
  const looseStandardPattern =
    /^\s*(?<code>(?:\d\s*){1,4}(?:[A-Z]\s*){1,4}(?:[\d.]\s*){0,12})\s+(?<text>.*)$/;
  const bulletPattern = /^\s*[•\-–o]\s+(?<itemText>.*)$/;

  let currentCode = null;
  let currentPreamble = [];
  let currentListItems = [];
  let isCollectingBullets = false;

  const normalizeCandidateCode = (rawCode) => {
    const compact = String(rawCode || "")
      .toUpperCase()
      .replace(/\s+/g, "")
      .replace(/\.+/g, ".");
    return compact;
  };

  const normalizeObjectiveText = (rawText) =>
    String(rawText || "")
      .replace(/\s+/g, " ")
      .trim();

  const saveStandard = (code, preambleLines, listItems) => {
    const normalizedCode = normalizeCandidateCode(code);
    const fullPreamble = normalizeObjectiveText(preambleLines.join(" "));

    if (!normalizedCode || !fullPreamble) return;

    if (!listItems.length) {
      standardsData[normalizedCode] = {
        objective_text: fullPreamble,
        objective_code: normalizedCode,
      };
      return;
    }

    for (let i = 0; i < listItems.length; i += 1) {
      const subCode = `${normalizedCode}.${String(i + 1).padStart(2, "0")}`;
      const combinedText = normalizeObjectiveText(`${fullPreamble} ${listItems[i]}`);
      standardsData[subCode] = {
        objective_text: combinedText,
        objective_code: subCode,
      };
    }
  };

  const lines = String(pdfText || "")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd());

  for (const line of lines) {
    const stdMatch = line.match(standardPattern);
    const looseStdMatch = line.match(looseStandardPattern);
    const bulletMatch = line.match(bulletPattern);

    if (stdMatch?.groups || looseStdMatch?.groups) {
      if (currentCode) {
        saveStandard(currentCode, currentPreamble, currentListItems);
      }

      const codeRaw = stdMatch?.groups?.code || looseStdMatch?.groups?.code || "";
      currentCode = normalizeCandidateCode(codeRaw);
      const initialText = normalizeObjectiveText(
        stdMatch?.groups?.text || looseStdMatch?.groups?.text || "",
      );
      currentPreamble = initialText ? [initialText] : [];
      currentListItems = [];
      isCollectingBullets = false;
      continue;
    }

    if (bulletMatch?.groups && currentCode) {
      isCollectingBullets = true;
      currentListItems.push(String(bulletMatch.groups.itemText || "").trim());
      continue;
    }

    if (!currentCode) continue;
    const cleanLine = line.trim();
    if (!cleanLine) continue;

    if (isCollectingBullets && currentListItems.length > 0) {
      currentListItems[currentListItems.length - 1] += ` ${cleanLine}`;
    } else {
      currentPreamble.push(cleanLine);
    }
  }

  if (currentCode) {
    saveStandard(currentCode, currentPreamble, currentListItems);
  }

  let rows = Object.values(standardsData).filter(
    (row) => row?.objective_code && row?.objective_text,
  );

  if (rows.length > 0) return rows;

  // Fallback parser for PDFs where extracted text is flattened without line structure.
  const flattened = String(pdfText || "").replace(/\s+/g, " ").trim();
  if (!flattened) return [];

  const codeRegex = /\b(?<code>\d+[A-Z]+(?:\d+)?(?:\.\d+)?)\b/g;
  const looseCodeRegex =
    /\b(?<code>(?:\d\s*){1,4}(?:[A-Z]\s*){1,4}(?:[\d.]\s*){0,12})\b/g;
  const matches = [];
  let match;
  while ((match = codeRegex.exec(flattened)) !== null) {
    const code = normalizeCandidateCode(match.groups?.code || "");
    if (code) matches.push({ code, index: match.index });
  }
  while ((match = looseCodeRegex.exec(flattened)) !== null) {
    const code = normalizeCandidateCode(match.groups?.code || "");
    if (code) matches.push({ code, index: match.index });
  }
  matches.sort((a, b) => a.index - b.index);

  const fallbackRows = [];
  for (let i = 0; i < matches.length; i += 1) {
    const current = matches[i];
    const next = matches[i + 1];
    if (!current.code) continue;

    const textStart = current.index + current.code.length;
    const textEnd = next ? next.index : flattened.length;
    const objectiveText = normalizeObjectiveText(flattened.slice(textStart, textEnd));

    if (!objectiveText) continue;
    fallbackRows.push({
      objective_code: current.code,
      objective_text: objectiveText,
    });
  }

  // De-duplicate repeated captures by code+text signature.
  const dedup = new Map();
  for (const row of fallbackRows) {
    const key = `${row.objective_code}::${row.objective_text}`;
    if (!dedup.has(key)) dedup.set(key, row);
  }
  rows = Array.from(dedup.values());
  return rows;
}

async function clearCollection(collectionName) {
  const snapshot = await getDb().collection(collectionName).get();
  if (snapshot.empty) return;

  let batch = getDb().batch();
  let ops = 0;

  for (const doc of snapshot.docs) {
    batch.delete(doc.ref);
    ops += 1;

    if (ops >= 400) {
      await batch.commit();
      batch = getDb().batch();
      ops = 0;
    }
  }

  if (ops > 0) {
    await batch.commit();
  }
}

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
      const { CourseID, CourseName, Timeline, Objectives = [] } = req.body;

      if (!CourseID || !CourseName) {
        return res.status(400).json({
          error: "Validation error",
          message: "CourseID and CourseName are required",
        });
      }

      const courseData = {
        CourseID,
        CourseName,
        Timeline: Timeline || null,
        Objectives: Array.isArray(Objectives) ? Objectives : [],
        created_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
        created_by: req.user.email,
      };

      const docRef = await getDb()
        .collection("Courses_Objectives")
        .add(courseData);

      console.log(`✅ Course created by ${req.user.email}: ${CourseID} - ${CourseName}`);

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
      const { CourseID, CourseName, Timeline, Objectives } = req.body;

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

      if (CourseID !== undefined) updateData.CourseID = CourseID;
      if (CourseName !== undefined) updateData.CourseName = CourseName;
      if (Timeline !== undefined) updateData.Timeline = Timeline;
      if (Objectives !== undefined)
        updateData.Objectives = Array.isArray(Objectives) ? Objectives : [];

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
        `✅ Course deleted by ${req.user.email}: ${id} (${courseData.CourseID})`,
      );

      res.json({
        success: true,
        message: `Course "${courseData.CourseID} - ${courseData.CourseName}" deleted successfully`,
      });
    } catch (err) {
      console.error("Error deleting course:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

// =====================================================
// OBJECTIVE CRUD OPERATIONS
// Objectives are embedded objects inside a course document's
// Objectives array: [{ Description, CAPTEStandards[] }].
// These endpoints modify the parent course doc AND sync
// the matching Client_Mappings document.
// =====================================================

/**
 * Sync Objectives from Courses_Objectives → Client_Mappings.
 * Preserves existing CAPTEStandards on matching objectives.
 */
async function syncObjectivesToClientMappings(courseId, newObjectives, userEmail) {
  try {
    const courseDoc = await getDb().collection("Courses_Objectives").doc(courseId).get();
    if (!courseDoc.exists) return;
    const courseCode = courseDoc.data().CourseID;
    if (!courseCode) return;

    const cmSnap = await getDb()
      .collection("Client_Mappings")
      .where("CourseID", "==", courseCode)
      .limit(1)
      .get();

    if (cmSnap.empty) return;

    const cmDoc = cmSnap.docs[0];
    const existing = Array.isArray(cmDoc.data().Objectives)
      ? cmDoc.data().Objectives
      : (cmDoc.data().Objectives ? Object.values(cmDoc.data().Objectives) : []);

    // Lookup existing CAPTEStandards by Description
    const byDesc = new Map();
    for (const obj of existing) {
      if (obj.Description) byDesc.set(obj.Description, obj.CAPTEStandards || []);
    }

    // Merge: new Descriptions list, preserve CAPTEStandards where Description matches
    const merged = newObjectives.map((obj) => ({
      Description: obj.Description,
      CAPTEStandards: byDesc.get(obj.Description) || obj.CAPTEStandards || [],
    }));

    await cmDoc.ref.update({
      Objectives: merged,
      updated_at: admin.firestore.FieldValue.serverTimestamp(),
      updated_by: userEmail,
    });

    console.log(`✅ Synced ${merged.length} objectives to Client_Mappings for ${courseCode}`);
  } catch (err) {
    console.warn(`⚠️ Client_Mappings sync failed for ${courseId}:`, err.message);
  }
}

// =====================================================
// =====================================================

/**
 * Add an objective to a course's embedded Objectives array
 * @route POST /objectives
 * @access Private - requires admin role
 * @body {string} Description - The objective text (required)
 * @body {string} course_id   - Parent course document ID (required)
 */
app.post(
  "/objectives",
  verifyToken,
  requireRole("admin"),
  auditLog("create", "Courses_Objectives"),
  async (req, res) => {
    try {
      const { Description, course_id } = req.body;

      if (!Description) {
        return res.status(400).json({
          error: "Validation error",
          message: "Description is required",
        });
      }

      if (!course_id) {
        return res.status(400).json({
          error: "Validation error",
          message: "course_id is required — objectives are embedded in course documents",
        });
      }

      const courseRef = getDb().collection("Courses_Objectives").doc(course_id);
      const courseDoc = await courseRef.get();

      if (!courseDoc.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "Parent course not found",
        });
      }

      // Get the current Objectives array and append the new objective
      const courseData = courseDoc.data();
      const currentObjectives = Array.isArray(courseData.Objectives)
        ? courseData.Objectives
        : (courseData.Objectives ? Object.values(courseData.Objectives) : []);

      const newObjective = { Description };
      currentObjectives.push(newObjective);

      await courseRef.update({
        Objectives: currentObjectives,
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_by: req.user.email,
      });

      // Sync to Client_Mappings
      await syncObjectivesToClientMappings(course_id, currentObjectives, req.user.email);

      // Clear cache
      objectiveCache.clear();

      console.log(
        `✅ Objective added to course ${course_id} by ${req.user.email}: "${Description.substring(0, 50)}"`,
      );

      res.status(201).json({
        success: true,
        message: "Objective added to course successfully",
        objective: newObjective,
        objective_index: currentObjectives.length - 1,
      });
    } catch (err) {
      console.error("Error creating objective:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

/**
 * Update an embedded objective within a course's Objectives array
 * @route PUT /objectives/:courseId
 * @access Private - requires admin role
 * @param {string} courseId        - Parent course document ID
 * @body  {string} Description    - Updated objective text
 * @body  {number} objective_index - Zero-based index in the Objectives array
 */
app.put(
  "/objectives/:courseId",
  verifyToken,
  requireRole("admin"),
  auditLog("update", "Courses_Objectives"),
  async (req, res) => {
    try {
      const { courseId } = req.params;
      const { Description, objective_index } = req.body;

      if (objective_index === undefined || objective_index === null) {
        return res.status(400).json({
          error: "Validation error",
          message: "objective_index is required",
        });
      }

      const courseRef = getDb().collection("Courses_Objectives").doc(courseId);
      const courseDoc = await courseRef.get();

      if (!courseDoc.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "Course not found",
        });
      }

      const courseData = courseDoc.data();
      const objectives = Array.isArray(courseData.Objectives)
        ? [...courseData.Objectives]
        : (courseData.Objectives ? Object.values(courseData.Objectives) : []);

      const idx = Number(objective_index);
      if (idx < 0 || idx >= objectives.length) {
        return res.status(400).json({
          error: "Validation error",
          message: `objective_index ${idx} out of range (0-${objectives.length - 1})`,
        });
      }

      // Update the specific objective in the array
      if (Description !== undefined) objectives[idx].Description = Description;

      await courseRef.update({
        Objectives: objectives,
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_by: req.user.email,
      });

      // Sync to Client_Mappings
      await syncObjectivesToClientMappings(courseId, objectives, req.user.email);

      // Clear cache
      objectiveCache.clear();

      console.log(
        `✅ Objective ${idx} updated in course ${courseId} by ${req.user.email}`,
      );

      res.json({
        success: true,
        message: "Objective updated successfully",
        objective: objectives[idx],
      });
    } catch (err) {
      console.error("Error updating objective:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

/**
 * Remove an embedded objective from a course's Objectives array
 * @route DELETE /objectives/:courseId
 * @access Private - requires admin role
 * @param {string} courseId         - Parent course document ID
 * @query {number} objective_index  - Zero-based index in the Objectives array
 */
app.delete(
  "/objectives/:courseId",
  verifyToken,
  requireRole("admin"),
  auditLog("delete", "Courses_Objectives"),
  async (req, res) => {
    try {
      const { courseId } = req.params;
      const objective_index =
        req.query.objective_index ?? req.body?.objective_index;

      if (objective_index === undefined || objective_index === null) {
        return res.status(400).json({
          error: "Validation error",
          message: "objective_index is required",
        });
      }

      const courseRef = getDb().collection("Courses_Objectives").doc(courseId);
      const courseDoc = await courseRef.get();

      if (!courseDoc.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "Course not found",
        });
      }

      const courseData = courseDoc.data();
      const objectives = Array.isArray(courseData.Objectives)
        ? [...courseData.Objectives]
        : (courseData.Objectives ? Object.values(courseData.Objectives) : []);

      const idx = Number(objective_index);
      if (idx < 0 || idx >= objectives.length) {
        return res.status(400).json({
          error: "Validation error",
          message: `objective_index ${idx} out of range (0-${objectives.length - 1})`,
        });
      }

      const removed = objectives.splice(idx, 1)[0];

      await courseRef.update({
        Objectives: objectives,
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_by: req.user.email,
      });

      // Sync to Client_Mappings
      await syncObjectivesToClientMappings(courseId, objectives, req.user.email);

      // Clear cache
      objectiveCache.clear();

      console.log(
        `✅ Objective ${idx} removed from course ${courseId} by ${req.user.email}: "${(removed.Description || "").substring(0, 50)}"`,
      );

      res.json({
        success: true,
        message: "Objective removed from course successfully",
      });
    } catch (err) {
      console.error("Error deleting objective:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

/**
 * Bulk import courses and objectives from CSV-transformed payload
 * @route POST /courses/import-csv
 * @access Private - requires admin role
 */
app.post(
  "/courses/import-csv",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  auditLog("create", "Courses_Objectives"),
  async (req, res) => {
    try {
      const { courses } = req.body;

      if (!Array.isArray(courses) || courses.length === 0) {
        return res.status(400).json({
          error: "Validation error",
          message: "courses array is required and must not be empty",
        });
      }

      const normalizedCourses = [];

      for (const [index, rawCourse] of courses.entries()) {
        const courseId = String(
          rawCourse?.CourseID ?? rawCourse?.courseId ?? rawCourse?.code ?? "",
        ).trim();
        const courseName = String(
          rawCourse?.CourseName ?? rawCourse?.courseName ?? rawCourse?.name ?? "",
        ).trim();
        const timeline = String(
          rawCourse?.Timeline ?? rawCourse?.semester ?? "",
        ).trim();
        const yearRaw = rawCourse?.Year ?? rawCourse?.year ?? "";
        let year = null;

        if (yearRaw !== null && yearRaw !== undefined && String(yearRaw).trim() !== "") {
          const parsedYear = Number.parseInt(String(yearRaw), 10);
          if (Number.isNaN(parsedYear)) {
            return res.status(400).json({
              error: "Validation error",
              message: `Invalid Year at course index ${index}: ${yearRaw}`,
            });
          }
          year = parsedYear;
        }

        if (!courseId || !courseName) {
          return res.status(400).json({
            error: "Validation error",
            message: `CourseID and CourseName are required at course index ${index}`,
          });
        }
        if (courseId.includes("/")) {
          return res.status(400).json({
            error: "Validation error",
            message: `CourseID cannot contain "/" at course index ${index}`,
          });
        }

        const rawObjectives = rawCourse?.Objectives;
        const objectiveList = Array.isArray(rawObjectives) ?
          rawObjectives :
          (rawObjectives && typeof rawObjectives === "object" ?
            Object.values(rawObjectives) :
            []);

        const objectives = {};
        let objectiveNumber = 1;

        for (const rawObjective of objectiveList) {
          const description = String(
            rawObjective?.Description ??
              rawObjective?.description ??
              rawObjective?.objective_text ??
              "",
          ).trim();

          if (!description) continue;

          objectives[objectiveNumber] = {
            Description: description,
          };
          objectiveNumber += 1;
    
        }

        normalizedCourses.push({
          CourseID: courseId,
          CourseName: courseName,
          Timeline: timeline || null,
          Year: year,
          Objectives: objectives,
        });
      }

      let batch = getDb().batch();
      let opsInBatch = 0;
      let createdCount = 0;
      let updatedCount = 0;
      let totalObjectives = 0;

      for (const course of normalizedCourses) {
        totalObjectives += Object.keys(course.Objectives || {}).length;

        const docRef = getDb()
          .collection("Courses_Objectives")
          .doc(course.CourseID);
        const existing = await docRef.get();

        const nowData = {
          ...course,
          imported_at: admin.firestore.FieldValue.serverTimestamp(),
          imported_by: req.user.email,
          updated_at: admin.firestore.FieldValue.serverTimestamp(),
          updated_by: req.user.email,
        };

        if (existing.exists) {
          batch.set(docRef, nowData, { merge: true });
          updatedCount += 1;
        } else {
          batch.set(docRef, {
            ...nowData,
            created_at: admin.firestore.FieldValue.serverTimestamp(),
            created_by: req.user.email,
          });
          createdCount += 1;
        }

        opsInBatch += 1;

        if (opsInBatch >= 400) {
          await batch.commit();
          batch = getDb().batch();
          opsInBatch = 0;
        }
      }

      if (opsInBatch > 0) {
        await batch.commit();
      }

      const aiMappingSummary = await generateAiMappingsForCourses(
        normalizedCourses,
        req.user.email,
      );

      objectiveCache.clear();

      res.json({
        success: true,
        message: "CSV import completed successfully",
        summary: {
          courses_received: normalizedCourses.length,
          courses_created: createdCount,
          courses_updated: updatedCount,
          objectives_imported: totalObjectives,
          ai_mappings_generated: aiMappingSummary.generated,
          ai_mappings_failed: aiMappingSummary.failed,
          ai_mapping_skipped: aiMappingSummary.skipped,
        },
      });
    } catch (err) {
      console.error("Error importing CSV courses:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

// =====================================================
// CAPTE STANDARDS CRUD OPERATIONS
// =====================================================

/**
 * Convert an uploaded CAPTE PDF to JSON and import to Capte_Standards
 * @route POST /capte/import-pdf
 * @access Private - requires admin role
 * @body { storagePath: string, bucket?: string, clearExisting?: boolean }
 */
app.post(
  "/capte/import-pdf",
  verifyToken,
  requireRole("admin"),
  auditLog("create", "Capte_Standards"),
  async (req, res) => {
    const {
      storagePath,
      fileName,
      pdfBase64,
      bucket,
      clearExisting = false,
    } = req.body || {};

    const hasStoragePath = typeof storagePath === "string" && storagePath.trim() !== "";
    const hasInlinePdf = typeof pdfBase64 === "string" && pdfBase64.trim() !== "";

    if (!hasStoragePath && !hasInlinePdf) {
      return res.status(400).json({
        error: "Validation error",
        message: "Provide either storagePath or pdfBase64",
      });
    }

    if (hasStoragePath && !storagePath.toLowerCase().endsWith(".pdf")) {
      return res.status(400).json({
        error: "Validation error",
        message: "storagePath must point to a .pdf file",
      });
    }

    if (hasInlinePdf) {
      const inferredName = String(fileName || "uploaded-capte.pdf");
      if (!inferredName.toLowerCase().endsWith(".pdf")) {
        return res.status(400).json({
          error: "Validation error",
          message: "fileName must end with .pdf when using pdfBase64",
        });
      }
    }

    try {
      let pdfBuffer;

      if (hasStoragePath) {
        const storage = admin.storage();
        const activeBucket = bucket ?
          storage.bucket(bucket) :
          storage.bucket();
        const [downloaded] = await activeBucket.file(storagePath).download();
        pdfBuffer = downloaded;
      } else {
        const sanitizedBase64 = String(pdfBase64)
          .replace(/^data:application\/pdf;base64,/, "")
          .trim();
        pdfBuffer = Buffer.from(sanitizedBase64, "base64");
        if (!pdfBuffer.length) {
          return res.status(400).json({
            error: "Validation error",
            message: "pdfBase64 is empty or invalid",
          });
        }
      }

      let extractedText = "";
      try {
        extractedText = await extractPdfTextWithPdfParse(pdfBuffer);
      } catch (pdfParseErr) {
        console.warn("pdf-parse failed, using low-level fallback:", pdfParseErr?.message);
        extractedText = extractPdfText(pdfBuffer);
      }
      const standards = parseCapteStandardsFromText(extractedText);
      const readability = scoreExtractedTextReadability(standards);

      if (standards.length === 0 || readability.score < 0.35) {
        const normalizedPreview = String(extractedText || "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 400);
        return res.status(422).json({
          error: "No data extracted",
          message:
            standards.length === 0 ?
              "The PDF was processed but no CAPTE standards were extracted." :
              "Extracted CAPTE text appears unreadable. Likely a font-encoding/CID mapping issue.",
          diagnostics: {
            extracted_text_length: String(extractedText || "").length,
            extracted_text_preview: normalizedPreview,
            parsed_rows: standards.length,
            readability_score: Number(readability.score.toFixed(3)),
          },
        });
      }

      if (clearExisting) {
        await clearCollection("Capte_Standards");
      }

      let batch = getDb().batch();
      let ops = 0;

      for (const standard of standards) {
        const safeId = standard.objective_code.replaceAll("/", "_");
        const ref = getDb().collection("Capte_Standards").doc(safeId);

        batch.set(ref, {
          ...standard,
          source_pdf: hasStoragePath ?
            storagePath :
            String(fileName || "uploaded-capte.pdf"),
          imported_by: req.user.email,
          imported_at: admin.firestore.FieldValue.serverTimestamp(),
          updated_at: admin.firestore.FieldValue.serverTimestamp(),
        }, { merge: true });
        ops += 1;

        if (ops >= 400) {
          await batch.commit();
          batch = getDb().batch();
          ops = 0;
        }
      }

      if (ops > 0) {
        await batch.commit();
      }

      return res.json({
        success: true,
        message: "CAPTE PDF parsed and imported successfully",
        summary: {
          source: hasStoragePath ?
            storagePath :
            String(fileName || "uploaded-capte.pdf"),
          imported_count: standards.length,
          clear_existing: Boolean(clearExisting),
          target_collection: "Capte_Standards",
        },
      });
    } catch (err) {
      console.error("Error converting/importing CAPTE PDF:", err);
      return res.status(500).json({
        error: "Import failed",
        message: err.message,
      });
    }
  },
);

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

function sanitizeJsonResponse(rawText) {
  if (typeof rawText !== "string") return "{}";
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```json\s*([\s\S]*?)\s*```/i);
  if (fenced && fenced[1]) return fenced[1].trim();
  return trimmed.replace(/^```[\w-]*\s*/i, "").replace(/\s*```$/i, "").trim();
}

function normalizeConfidence(value) {
  const parsed = Number.parseFloat(String(value));
  if (Number.isNaN(parsed)) return 0;
  return Math.max(0, Math.min(1, parsed));
}

async function getCapteStandardsForMapping() {
  const snapshot = await getDb().collection("Capte_Standards").get();
  return snapshot.docs.map((doc) => ({
    id: doc.id,
    objective_code: String(doc.data().objective_code || "").trim(),
    objective_text: String(doc.data().objective_text || "").trim(),
  }));
}

async function runGeminiMapping(objectiveText, standards) {
  const apiKey = process.env.GEMINI;
  if (!apiKey) {
    throw new Error("GEMINI secret is not configured");
  }
  if (!Array.isArray(standards) || standards.length === 0) {
    throw new Error("No CAPTE standards available for AI mapping");
  }

  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });
  const standardsContext = standards
    .map(
      (s) =>
        `- id: ${s.id}\n  code: ${s.objective_code}\n  text: ${s.objective_text}`,
    )
    .join("\n");

  const prompt = `
You map course objectives to CAPTE standards.

Choose the best single standard from the list below.
Return ONLY valid JSON with this shape:
{
  "standard_id": "firestore-document-id",
  "standard_code": "objective_code",
  "confidence": 0.0,
  "rationale": "short explanation"
}

CAPTE standards:
${standardsContext}

Course objective:
${objectiveText}
`;

  const result = await model.generateContent(prompt);
  const responseText = result.response.text();
  const jsonText = sanitizeJsonResponse(responseText);

  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    console.error("Gemini raw output:", responseText);
    throw new Error("Gemini returned invalid JSON");
  }

  return {
    standard_id: String(parsed.standard_id || "").trim(),
    standard_code: String(parsed.standard_code || "").trim(),
    confidence: normalizeConfidence(parsed.confidence),
    rationale: String(parsed.rationale || "").trim(),
    model: "gemini-2.5-flash",
    prompt_version: "v2",
  };
}

function resolveMappedStandard(aiResult, standards) {
  const byId = standards.find((s) => s.id === aiResult.standard_id);
  if (byId) return byId;

  const targetCode = aiResult.standard_code.toLowerCase();
  if (!targetCode) return null;

  return (
    standards.find((s) => s.objective_code.toLowerCase() === targetCode) || null
  );
}

function buildAiMappingId(courseId, objectiveNumber, objectiveText) {
  const signature = `${courseId}::${objectiveNumber}::${objectiveText}`;
  const digest = createHash("sha256").update(signature).digest("hex").slice(0, 24);
  return `ai_${digest}`;
}

async function upsertAiMapping(mappingInput, actorEmail) {
  const mappingId = buildAiMappingId(
    mappingInput.CourseID,
    mappingInput.objective_number,
    mappingInput.objective_text,
  );
  const mappingRef = getDb().collection("AI_Mappings").doc(mappingId);

  const payload = {
    course_id: mappingInput.CourseID,
    course_name: mappingInput.CourseName || null,
    timeline: mappingInput.Timeline || null,
    year: mappingInput.Year ?? null,
    objective_number: mappingInput.objective_number,
    objective_text: mappingInput.objective_text,
    standard_id: mappingInput.standard_id || null,
    standard_code: mappingInput.standard_code || null,
    standard_text: mappingInput.standard_text || null,
    confidence: normalizeConfidence(mappingInput.confidence),
    rationale: mappingInput.rationale || "",
    source: mappingInput.source || "ai",
    status: "pending_review",
    model: mappingInput.model || null,
    prompt_version: mappingInput.prompt_version || null,
    generated_at: admin.firestore.FieldValue.serverTimestamp(),
    updated_at: admin.firestore.FieldValue.serverTimestamp(),
    updated_by: actorEmail,
  };

  const existing = await mappingRef.get();
  if (existing.exists) {
    await mappingRef.set(payload, { merge: true });
  } else {
    await mappingRef.set({
      ...payload,
      created_at: admin.firestore.FieldValue.serverTimestamp(),
      created_by: actorEmail,
    });
  }
}

async function generateAiMappingsForCourses(courses, actorEmail) {
  const result = { generated: 0, failed: 0, skipped: 0 };
  if (!Array.isArray(courses) || courses.length === 0) return result;

  const standards = await getCapteStandardsForMapping();
  if (standards.length === 0) {
    result.skipped = courses.reduce(
      (acc, c) => acc + Object.keys(c.Objectives || {}).length,
      0,
    );
    return result;
  }

  for (const course of courses) {
    const objectiveEntries = Object.entries(course.Objectives || {});
    for (const [objectiveNumber, objectiveData] of objectiveEntries) {
      const objectiveText = String(objectiveData?.Description || "").trim();
      if (!objectiveText) {
        result.skipped += 1;
        continue;
      }

      try {
        const aiResult = await runGeminiMapping(objectiveText, standards);
        const standard = resolveMappedStandard(aiResult, standards);

        await upsertAiMapping(
          {
            ...course,
            objective_number: Number.parseInt(String(objectiveNumber), 10) || 0,
            objective_text: objectiveText,
            standard_id: standard?.id || null,
            standard_code: standard?.objective_code || aiResult.standard_code || null,
            standard_text: standard?.objective_text || null,
            confidence: aiResult.confidence,
            rationale: aiResult.rationale,
            source: "ai",
            model: aiResult.model,
            prompt_version: aiResult.prompt_version,
          },
          actorEmail,
        );
        result.generated += 1;
      } catch (err) {
        console.error(
          `AI mapping failed for ${course.CourseID} objective ${objectiveNumber}:`,
          err.message,
        );
        result.failed += 1;
      }
    }
  }

  return result;
}

app.get("/ai_mappings", verifyToken, requireRole("admin"), async (req, res) => {
  try {
    const snapshot = await getDb().collection("AI_Mappings").get();
    const data = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
    res.json(data);
  } catch (err) {
    console.error("Error loading AI mappings:", err);
    res.status(500).json({ error: err.message });
  }
});

app.post(
  "/ai_mappings",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  auditLog("create", "AI_Mappings"),
  async (req, res) => {
    try {
      const {
        course_id,
        course_name,
        timeline,
        year,
        objective_number,
        objective_text,
        standard_id,
        standard_code,
        standard_text,
        confidence,
        rationale,
      } = req.body;

      if (!objective_text) {
        return res.status(400).json({
          error: "Validation error",
          message: "objective_text is required",
        });
      }

      const numericObjectiveNumber = Number.parseInt(String(objective_number), 10);

      const data = {
        CourseID: String(course_id || "").trim(),
        CourseName: String(course_name || "").trim(),
        Timeline: String(timeline || "").trim(),
        Year: year ?? null,
        objective_number: Number.isNaN(numericObjectiveNumber) ?
          0 :
          numericObjectiveNumber,
        objective_text: String(objective_text || "").trim(),
        standard_id: standard_id || null,
        standard_code: standard_code || null,
        standard_text: standard_text || null,
        confidence: normalizeConfidence(confidence),
        rationale: String(rationale || "").trim(),
        source: "admin",
      };

      await upsertAiMapping(data, req.user.email);

      res.status(201).json({
        success: true,
        message: "AI mapping added successfully",
      });
    } catch (err) {
      console.error("Error creating AI mapping:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

app.put(
  "/ai_mappings/:id",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  auditLog("update", "AI_Mappings"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const {
        course_id,
        course_name,
        timeline,
        year,
        objective_number,
        objective_text,
        standard_id,
        standard_code,
        standard_text,
        confidence,
        rationale,
      } = req.body;

      const docRef = getDb().collection("AI_Mappings").doc(id);
      const existing = await docRef.get();

      if (!existing.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "AI mapping not found",
        });
      }

      const updateData = {
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_by: req.user.email,
        source: "admin",
      };

      if (course_id !== undefined) updateData.course_id = String(course_id).trim();
      if (course_name !== undefined)
        updateData.course_name = String(course_name).trim();
      if (timeline !== undefined) updateData.timeline = String(timeline).trim();
      if (year !== undefined) updateData.year = year;
      if (objective_number !== undefined) {
        const parsed = Number.parseInt(String(objective_number), 10);
        updateData.objective_number = Number.isNaN(parsed) ? 0 : parsed;
      }
      if (objective_text !== undefined)
        updateData.objective_text = String(objective_text).trim();
      if (standard_id !== undefined) updateData.standard_id = standard_id || null;
      if (standard_code !== undefined)
        updateData.standard_code = standard_code || null;
      if (standard_text !== undefined)
        updateData.standard_text = standard_text || null;
      if (confidence !== undefined)
        updateData.confidence = normalizeConfidence(confidence);
      if (rationale !== undefined) updateData.rationale = String(rationale || "");

      await docRef.update(updateData);

      res.json({
        success: true,
        message: "AI mapping updated successfully",
      });
    } catch (err) {
      console.error("Error updating AI mapping:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

app.delete(
  "/ai_mappings/:id",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  auditLog("delete", "AI_Mappings"),
  async (req, res) => {
    try {
      const { id } = req.params;

      const docRef = getDb().collection("AI_Mappings").doc(id);
      const existing = await docRef.get();

      if (!existing.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "AI mapping not found",
        });
      }

      await docRef.delete();
      res.json({ success: true, message: "AI mapping deleted successfully" });
    } catch (err) {
      console.error("Error deleting AI mapping:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

app.post(
  "/ai_mappings/:id/approve",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  auditLog("approve", "AI_Mappings"),
  async (req, res) => {
    try {
      const { id } = req.params;

      const aiRef = getDb().collection("AI_Mappings").doc(id);
      const aiSnap = await aiRef.get();

      if (!aiSnap.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "AI mapping not found",
        });
      }

      const data = aiSnap.data();
      const finalizedRef = getDb().collection("Finalized_Mappings").doc(id);
      await finalizedRef.set({
        ...data,
        status: "finalized",
        finalized_at: admin.firestore.FieldValue.serverTimestamp(),
        finalized_by: req.user.email,
      });

      await aiRef.delete();

      res.json({
        success: true,
        message: "Mapping approved and moved to Finalized_Mappings",
      });
    } catch (err) {
      console.error("Error approving AI mapping:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

// Callable Cloud Function
export const runAiMapping = functions
  .runWith({ secrets: [GEMINI] })
  .https.onCall(async (data, context) => {
    if (!context.auth) {
      throw new functions.https.HttpsError(
        "unauthenticated",
        "Authentication required",
      );
    }

    // Only admins can run AI mappings (consumes Gemini API credits)
    const role = context.auth.token?.role;
    if (role !== "admin") {
      throw new functions.https.HttpsError(
        "permission-denied",
        "Admin role required to run AI mappings",
      );
    }

    const objectiveText = String(data?.objectiveText || "").trim();
    if (!objectiveText) {
      throw new functions.https.HttpsError(
        "invalid-argument",
        "objectiveText is required",
      );
    }

    const standards = await getCapteStandardsForMapping();
    const aiResult = await runGeminiMapping(objectiveText, standards);
    const standard = resolveMappedStandard(aiResult, standards);

    return {
      standard_id: standard?.id || aiResult.standard_id || null,
      standard_code: standard?.objective_code || aiResult.standard_code || null,
      standard_text: standard?.objective_text || null,
      confidence: aiResult.confidence,
      rationale: aiResult.rationale,
      model: aiResult.model,
      prompt_version: aiResult.prompt_version,
    };
  });
// Cache management endpoint
app.post("/cache/clear", verifyToken, requireRole("admin"), async (req, res) => {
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

// Export Express app for testing
export { app as _testApp };
