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
import { GoogleAuth } from "google-auth-library";
import { defineSecret } from "firebase-functions/params";
import mammoth from "mammoth";
import WordExtractor from "word-extractor";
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
app.use(
  cors({
    origin: true,
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);
app.options("*", cors());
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
const CAPTE_STANDARDS_COLLECTION = "Capte_Standards";
const CAPTE_STANDARDS_SETS_COLLECTION = "Capte_Standards_Sets";
const DEFAULT_LEGACY_CAPTE_SET_ID = "capte-2024-legacy";
const DEFAULT_LEGACY_CAPTE_SET_NAME = "2024 CAPTE Standards";
const DEFAULT_LEGACY_CAPTE_SET_YEAR = "2024";
const MAX_ADMIN_UPLOAD_BYTES = 10 * 1024 * 1024;
const ALLOWED_ADMIN_UPLOAD_EXTENSIONS = new Set(["pdf", "doc", "docx"]);
const AI_ALIGNMENT_CHUNK_WORDS = 700;
// Keep the legacy Firestore collection names so existing production data continues to work.
const SYLLABUS_APPROVAL_COLLECTION = "AI_Mappings_Syllaby_Approval";
const CLIENT_MAPPINGS_SYLLABUS_COLLECTION = "Client_Mappings_Syllaby";
const SYLLABUS_REVIEW_PENDING = "pending";
const SYLLABUS_REVIEW_APPROVED = "approved";
const SYLLABUS_REVIEW_DENIED = "denied";
const SYLLABUS_SEMESTER_ONE = "Semester I";
const SYLLABUS_SEMESTER_TWO = "Semester II";
const SYLLABUS_SEMESTER_SUMMER = "Summer";
const ADMIN_UPLOAD_EDIT_PREFIX =
  process.env.ADMIN_UPLOAD_EDIT_PREFIX || "admin_upload_edits";
const MAX_EDITABLE_WORKING_COPY_BYTES = 2 * 1024 * 1024;
const VALID_SYLLABUS_REVIEW_STATUSES = new Set([
  SYLLABUS_REVIEW_PENDING,
  SYLLABUS_REVIEW_APPROVED,
  SYLLABUS_REVIEW_DENIED,
]);
const PREVIEW_TEXT_EXTENSIONS = new Set([
  "csv",
  "json",
  "md",
  "text",
  "tsv",
  "txt",
]);
const AI_ALIGNMENT_JOB_NAME =
  process.env.AI_ALIGNMENT_JOB_NAME || "kspt-ai-alignment";
const AI_ALIGNMENT_JOB_REGION =
  process.env.AI_ALIGNMENT_JOB_REGION || "us-central1";
const AI_ALIGNMENT_INPUT_PREFIX =
  process.env.AI_ALIGNMENT_INPUT_PREFIX || "admin_uploads/";
const AI_ALIGNMENT_OUTPUT_PREFIX =
  process.env.AI_ALIGNMENT_OUTPUT_PREFIX || "ai_alignment/outputs";
const AI_ALIGNMENT_PREVIEW_OUTPUT_PREFIX =
  process.env.AI_ALIGNMENT_PREVIEW_OUTPUT_PREFIX ||
  "ai_alignment/preview_outputs";
const CUSTOM_GEMINI_API_KEY_HEADER = "x-gemini-api-key";
const COURSE_OBJECTIVE_BULK_RERUN_MODEL =
  process.env.COURSE_OBJECTIVE_BULK_RERUN_MODEL || "gemini-2.5-flash-lite";
const GEMINI_PROVIDER = String(process.env.GEMINI_PROVIDER || "ai_studio")
  .trim()
  .toLowerCase();
const VERTEX_AI_SCOPE = "https://www.googleapis.com/auth/cloud-platform";
const wordExtractor = new WordExtractor();

const objectiveCache = createTTLCache(OBJECTIVE_TTL_MS);
const standardCache = createTTLCache(STANDARD_TTL_MS);
const GEMINI = defineSecret("GEMINI");
let _pdfParse = null;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isGeminiRateLimitError(err) {
  const message = String(err?.message || err || "").toLowerCase();
  return (
    message.includes("429") ||
    message.includes("resource_exhausted") ||
    message.includes("rate limit") ||
    message.includes("quota")
  );
}

function isGeminiTemporaryUnavailableError(err) {
  const message = String(err?.message || err || "").toLowerCase();
  return (
    message.includes("503") ||
    message.includes("service unavailable") ||
    message.includes("high demand") ||
    message.includes("temporarily unavailable") ||
    message.includes("try again later")
  );
}

function resolveGeminiProvider(options = {}) {
  const provider = String(options.provider || GEMINI_PROVIDER || "ai_studio")
    .trim()
    .toLowerCase();
  return provider === "vertex" ? "vertex" : "ai_studio";
}

function loadVertexAiConfig() {
  const project = String(
    process.env.VERTEX_AI_PROJECT ||
      process.env.GOOGLE_CLOUD_PROJECT ||
      process.env.GCLOUD_PROJECT ||
      process.env.GCP_PROJECT ||
      admin.app().options.projectId ||
      "",
  ).trim();
  const location =
    String(
      process.env.VERTEX_AI_LOCATION ||
        process.env.GOOGLE_CLOUD_LOCATION ||
        "global",
    ).trim() || "global";

  if (!project) {
    throw new Error(
      "Vertex AI requires VERTEX_AI_PROJECT (or GOOGLE_CLOUD_PROJECT / GCLOUD_PROJECT)",
    );
  }

  return { project, location };
}

function buildVertexAiGenerateContentUrl(modelName, vertexConfig) {
  const normalizedLocation =
    String(vertexConfig.location || "global").trim() || "global";
  const host =
    normalizedLocation === "global"
      ? "aiplatform.googleapis.com"
      : `${normalizedLocation}-aiplatform.googleapis.com`;

  return `https://${host}/v1/projects/${vertexConfig.project}/locations/${normalizedLocation}/publishers/google/models/${modelName}:generateContent`;
}

function parseGeminiApiErrorPayload(payload, status) {
  const message =
    payload?.error?.message ||
    payload?.error?.details?.[0]?.message ||
    payload?.error?.status ||
    payload?.message ||
    payload?.status ||
    "";
  const trimmedMessage = String(message || "").trim();
  if (!trimmedMessage) {
    return `Gemini request failed with status ${status}`;
  }
  return `${status} ${trimmedMessage}`;
}

function extractTextFromVertexResponse(payload) {
  const candidateParts = Array.isArray(payload?.candidates)
    ? payload.candidates.flatMap((candidate) => {
        if (!Array.isArray(candidate?.content?.parts)) return [];
        return candidate.content.parts;
      })
    : [];
  const text = candidateParts
    .map((part) => String(part?.text || "").trim())
    .filter(Boolean)
    .join("\n")
    .trim();

  if (text) return text;

  const promptFeedback = String(
    payload?.promptFeedback?.blockReason || "",
  ).trim();
  if (promptFeedback) {
    throw new Error(`Vertex AI returned no text output (${promptFeedback})`);
  }

  throw new Error("Vertex AI returned no text output");
}

async function generateVertexGeminiContent(prompt, modelName) {
  const vertexConfig = loadVertexAiConfig();
  const auth = new GoogleAuth({ scopes: [VERTEX_AI_SCOPE] });
  const client = await auth.getClient();
  const tokenResponse = await client.getAccessToken();
  const accessToken =
    typeof tokenResponse === "string" ? tokenResponse : tokenResponse?.token;

  if (!accessToken) {
    throw new Error("Unable to acquire Vertex AI access token");
  }

  const response = await fetch(
    buildVertexAiGenerateContentUrl(modelName, vertexConfig),
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [{ text: prompt }],
          },
        ],
        generationConfig: {
          responseMimeType: "application/json",
        },
      }),
    },
  );

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(parseGeminiApiErrorPayload(payload, response.status));
  }

  return extractTextFromVertexResponse(payload);
}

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
  return (
    String(stem)
      .replace(/[^a-zA-Z0-9._-]/g, "_")
      .replace(/^_+|_+$/g, "") || "report"
  );
}

function slugifyCapteSetPart(value = "") {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function normalizeCapteStandardsYear(value = "", fallback = "") {
  const match = String(value || "").match(/\b(19|20)\d{2}\b/);
  return match?.[0] || String(fallback || "").trim() || null;
}

function normalizeCapteStandardsLabel(value = "", fallbackYear = "") {
  const cleaned = String(value || "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned) return cleaned;
  const year = normalizeCapteStandardsYear(fallbackYear);
  return year ? `${year} CAPTE Standards` : "CAPTE Standards";
}

function buildCapteStandardsSetId({ label = "", year = "" } = {}) {
  const normalizedYear = normalizeCapteStandardsYear(year, "set");
  const normalizedLabel = slugifyCapteSetPart(label) || "capte-standards";
  const randomSuffix = randomBytes(3).toString("hex");
  return sanitizeReportStem(
    `${normalizedYear || "set"}-${normalizedLabel}-${randomSuffix}`,
  );
}

function cleanAiAlignmentText(value = "") {
  return String(value)
    .replace(/\u2019/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function chunkAiAlignmentText(
  value = "",
  chunkWords = AI_ALIGNMENT_CHUNK_WORDS,
) {
  const words = String(value).split(/\s+/).filter(Boolean);
  const chunks = [];

  for (let index = 0; index < words.length; index += chunkWords) {
    const chunk = words
      .slice(index, index + chunkWords)
      .join(" ")
      .trim();
    if (chunk) {
      chunks.push(chunk);
    }
  }

  return chunks;
}

async function extractPdfPagesWithPdfParse(buffer) {
  const pdfParse = await getPdfParse();
  const pages = [];

  const pagerender = async (pageData) => {
    const renderOptions = {
      normalizeWhitespace: false,
      disableCombineTextItems: false,
    };
    const textContent = await pageData.getTextContent(renderOptions);
    let lastY;
    let text = "";

    for (const item of textContent.items || []) {
      const piece = String(item?.str || "");
      if (!piece) continue;
      if (lastY === item.transform?.[5] || lastY === undefined) {
        text += piece;
      } else {
        text += `\n${piece}`;
      }
      lastY = item.transform?.[5];
    }

    const pageNumber = Number.isFinite(pageData.pageIndex)
      ? Number(pageData.pageIndex) + 1
      : pages.length + 1;
    pages.push({
      page: pageNumber,
      text,
    });

    return text;
  };

  await pdfParse(buffer, { pagerender });
  return pages;
}

async function buildPdfChunkLookup(buffer, requestedChunkIds = []) {
  const requested = new Set(
    (requestedChunkIds || [])
      .map((value) => String(value || "").trim())
      .filter(Boolean),
  );
  const shouldFilter = requested.size > 0;
  const pages = await extractPdfPagesWithPdfParse(buffer);
  const chunks = [];
  let chunkIndex = 1;

  for (const pageEntry of pages) {
    const cleanedPageText = cleanAiAlignmentText(pageEntry?.text || "");
    if (!cleanedPageText) continue;

    const pageChunks = chunkAiAlignmentText(
      cleanedPageText,
      AI_ALIGNMENT_CHUNK_WORDS,
    );
    for (const pageChunkText of pageChunks) {
      const chunkId = `c${String(chunkIndex).padStart(3, "0")}`;
      chunkIndex += 1;

      if (shouldFilter && !requested.has(chunkId)) {
        continue;
      }

      chunks.push({
        chunkId,
        page: pageEntry.page,
        pageLabel: String(pageEntry.page),
        text: pageChunkText,
      });
    }
  }

  if (!chunks.length && !shouldFilter) {
    chunks.push({
      chunkId: "c000",
      page: null,
      pageLabel: "N/A",
      text: "No extractable text.",
    });
  }

  return chunks;
}

async function downloadAdminUploadSource(documentSnapshot) {
  const data = documentSnapshot.data() || {};
  const storagePath = String(data.storage_path || "").trim();

  if (!storagePath) {
    const error = new Error(
      "This admin upload does not have a stored source file path.",
    );
    error.code = "missing-storage-path";
    throw error;
  }

  const bucketName =
    String(data.bucket_name || "").trim() || getDefaultStorageBucketName();
  const bucket = bucketName
    ? admin.storage().bucket(bucketName)
    : admin.storage().bucket();
  const sourceFile = bucket.file(storagePath);

  let buffer;
  try {
    [buffer] = await sourceFile.download();
  } catch (downloadError) {
    if (downloadError?.code === 404) {
      const missingError = new Error(
        "The source syllabus file could not be found in Cloud Storage.",
      );
      missingError.code = "storage-object-not-found";
      throw missingError;
    }
    throw downloadError;
  }

  const fileName =
    String(data.file_name || "").trim() ||
    path.posix.basename(storagePath) ||
    `${documentSnapshot.id}.bin`;
  const extension = getFileExtension(fileName || storagePath);
  const mimeType =
    String(data.mime_type || "").trim() || "application/octet-stream";

  return {
    data,
    storagePath,
    bucketName: bucket.name,
    buffer,
    fileName,
    safeFileName: sanitizeFileName(fileName),
    mimeType,
    extension,
  };
}

function normalizePreviewText(value = "") {
  return String(value || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .trim();
}

function normalizeEditableText(value = "") {
  return String(value || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\u0000/g, "");
}

function decodePreviewTextBuffer(buffer) {
  const utf8Text = String(buffer?.toString("utf8") || "").replace(
    /^\uFEFF/,
    "",
  );
  if (utf8Text.includes("\uFFFD")) {
    return String(buffer?.toString("latin1") || "").replace(/^\uFEFF/, "");
  }
  return utf8Text;
}

function collectPreviewMessages(messages = []) {
  return messages
    .map((entry) => String(entry?.message || entry || "").trim())
    .filter(Boolean)
    .join(" ");
}

async function buildDocxSourcePreview(buffer) {
  const [htmlResult, textResult] = await Promise.all([
    mammoth.convertToHtml({ buffer }),
    mammoth.extractRawText({ buffer }),
  ]);
  const html = String(htmlResult?.value || "").trim();
  const text = normalizePreviewText(textResult?.value || "");
  const message = collectPreviewMessages(htmlResult?.messages || []);

  if (html) {
    return {
      viewerType: "html",
      html,
      text: null,
      message: message || null,
    };
  }

  if (text) {
    return {
      viewerType: "text",
      html: null,
      text,
      message:
        message ||
        "Formatting could not be preserved for this DOCX file, so the preview is shown as plain text.",
    };
  }

  return {
    viewerType: "unsupported",
    html: null,
    text: null,
    message: "The DOCX file did not contain previewable content.",
  };
}

async function buildDocSourcePreview(buffer) {
  const document = await wordExtractor.extract(buffer);
  const sections = [
    document.getHeaders?.({ includeFooters: false }),
    document.getBody?.(),
    document.getTextboxes?.({ includeHeadersAndFooters: false }),
    document.getFootnotes?.(),
    document.getEndnotes?.(),
    document.getAnnotations?.(),
    document.getFooters?.(),
  ]
    .map((value) => normalizePreviewText(value))
    .filter(Boolean);
  const text = normalizePreviewText(sections.join("\n\n"));

  if (text) {
    return {
      viewerType: "text",
      html: null,
      text,
      message:
        "Legacy Word files are shown as extracted text inside the app. Layout formatting may differ from Word.",
    };
  }

  return {
    viewerType: "unsupported",
    html: null,
    text: null,
    message: "The DOC file did not contain previewable text.",
  };
}

async function extractPdfEditableText(buffer) {
  const pages = await extractPdfPagesWithPdfParse(buffer);
  const text = normalizeEditableText(
    pages
      .map((entry) => normalizeEditableText(entry?.text || "").trim())
      .filter(Boolean)
      .join("\n\n"),
  );

  return {
    text,
    message: text
      ? "Editing a PDF uses extracted text as a working copy. The original PDF layout stays unchanged."
      : "The PDF did not contain extractable text for editing.",
  };
}

async function extractDocxEditableText(buffer) {
  const result = await mammoth.extractRawText({ buffer });
  const text = normalizeEditableText(result?.value || "");
  const note = collectPreviewMessages(result?.messages || []);

  return {
    text,
    message:
      note ||
      "Editing a DOCX uses a plain-text working copy. The original uploaded Word file stays unchanged.",
  };
}

async function extractDocEditableText(buffer) {
  const document = await wordExtractor.extract(buffer);
  const sections = [
    document.getHeaders?.({ includeFooters: false }),
    document.getBody?.(),
    document.getTextboxes?.({ includeHeadersAndFooters: false }),
    document.getFootnotes?.(),
    document.getEndnotes?.(),
    document.getAnnotations?.(),
    document.getFooters?.(),
  ]
    .map((value) => normalizeEditableText(value))
    .filter(Boolean);
  const text = normalizeEditableText(sections.join("\n\n"));

  return {
    text,
    message: text
      ? "Editing a legacy DOC uses extracted text as a working copy. Formatting may differ from Word."
      : "The DOC file did not contain editable text.",
  };
}

function extractTextEditableText(source) {
  const text = normalizeEditableText(decodePreviewTextBuffer(source.buffer));
  const mimeType = String(source.mimeType || "").toLowerCase();
  const isCsv =
    source.extension === "csv" ||
    source.extension === "tsv" ||
    mimeType.includes("csv") ||
    mimeType.includes("tab-separated-values");

  return {
    text,
    message: isCsv
      ? "Editing a CSV uses the raw text working copy shown here."
      : "Editing updates a saved working copy without replacing the original uploaded file.",
  };
}

async function buildAdminUploadEditableSource(source) {
  const extension = String(source.extension || "")
    .trim()
    .toLowerCase();
  const mimeType = String(source.mimeType || "")
    .trim()
    .toLowerCase();

  if (extension === "pdf" || mimeType === "application/pdf") {
    const editable = await extractPdfEditableText(source.buffer);
    return {
      editable: Boolean(editable.text.trim()),
      editorType: "text",
      text: editable.text,
      message: editable.message,
    };
  }

  if (extension === "docx") {
    const editable = await extractDocxEditableText(source.buffer);
    return {
      editable: Boolean(editable.text.trim()),
      editorType: "text",
      text: editable.text,
      message: editable.message,
    };
  }

  if (extension === "doc") {
    const editable = await extractDocEditableText(source.buffer);
    return {
      editable: Boolean(editable.text.trim()),
      editorType: "text",
      text: editable.text,
      message: editable.message,
    };
  }

  if (
    PREVIEW_TEXT_EXTENSIONS.has(extension) ||
    mimeType.startsWith("text/") ||
    mimeType.includes("csv") ||
    mimeType.includes("json")
  ) {
    const editable = extractTextEditableText(source);
    return {
      editable: Boolean(editable.text.trim()),
      editorType: "text",
      text: editable.text,
      message: editable.message,
    };
  }

  return {
    editable: false,
    editorType: "unsupported",
    text: "",
    message: `Editing is not available for .${extension || "bin"} files yet.`,
  };
}

function buildTextSourcePreview(source) {
  const text = normalizePreviewText(decodePreviewTextBuffer(source.buffer));

  if (!text) {
    return {
      viewerType: "unsupported",
      html: null,
      text: null,
      message: "This file does not contain previewable text.",
    };
  }

  const mimeType = String(source.mimeType || "").toLowerCase();
  const viewerType =
    source.extension === "csv" ||
    source.extension === "tsv" ||
    mimeType.includes("csv") ||
    mimeType.includes("tab-separated-values")
      ? "csv"
      : "text";

  return {
    viewerType,
    html: null,
    text,
    message: null,
  };
}

async function buildAdminUploadSourcePreview(source) {
  const extension = String(source.extension || "")
    .trim()
    .toLowerCase();
  const mimeType = String(source.mimeType || "")
    .trim()
    .toLowerCase();

  if (extension === "pdf" || mimeType === "application/pdf") {
    return {
      viewerType: "pdf",
      html: null,
      text: null,
      message:
        "PDF files are rendered inline directly from the original upload.",
    };
  }

  if (extension === "docx") {
    return await buildDocxSourcePreview(source.buffer);
  }

  if (extension === "doc") {
    return await buildDocSourcePreview(source.buffer);
  }

  if (
    PREVIEW_TEXT_EXTENSIONS.has(extension) ||
    mimeType.startsWith("text/") ||
    mimeType.includes("csv") ||
    mimeType.includes("json")
  ) {
    return buildTextSourcePreview(source);
  }

  return {
    viewerType: "unsupported",
    html: null,
    text: null,
    message: `Embedded preview is not available for .${extension || "bin"} files yet.`,
  };
}

function normalizePrefix(prefix = "") {
  return String(prefix).replace(/^\/+|\/+$/g, "");
}

function buildAdminUploadWorkingCopyStoragePath(uploadId) {
  const prefix = normalizePrefix(ADMIN_UPLOAD_EDIT_PREFIX);
  return `${prefix}/${uploadId}/working-copy.txt`;
}

function buildAdminUploadEditedAnalysisStoragePath(
  uploadId,
  originalFileName = "",
) {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const safeStem = sanitizeReportStem(
    path.posix.parse(String(originalFileName || uploadId)).name,
  );
  const prefix = normalizePrefix(ADMIN_UPLOAD_EDIT_PREFIX);
  return `${prefix}/${uploadId}/${timestamp}_${safeStem || uploadId}_edited.docx`;
}

function buildAdminUploadPreviewAnalysisStoragePath(
  uploadId,
  originalFileName = "",
) {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const safeStem = sanitizeReportStem(
    path.posix.parse(String(originalFileName || uploadId)).name,
  );
  const prefix = normalizePrefix(ADMIN_UPLOAD_EDIT_PREFIX);
  return `${prefix}/${uploadId}/${timestamp}_${safeStem || uploadId}_preview.docx`;
}

function getStorageBucket(bucketName = "") {
  return bucketName
    ? admin.storage().bucket(bucketName)
    : admin.storage().bucket();
}

function getAdminUploadBucketName(data = {}) {
  return String(data.bucket_name || "").trim() || getDefaultStorageBucketName();
}

function getAdminUploadWorkingCopyBucketName(data = {}) {
  return (
    String(data.editable_working_copy_bucket_name || "").trim() ||
    getAdminUploadBucketName(data)
  );
}

function getAdminUploadAnalysisBucketName(data = {}) {
  return (
    String(data.analysis_bucket_name || "").trim() ||
    getAdminUploadBucketName(data)
  );
}

function collectAdminUploadReportStems(data = {}, fallbackId = "") {
  const stemCandidates = new Set();
  const values = [
    [data.analysis_storage_path, data.analysis_file_name],
    [data.storage_path, data.file_name || fallbackId],
  ];

  for (const [storagePathRaw, fileNameRaw] of values) {
    const storagePath = String(storagePathRaw || "").trim();
    const fileName = String(fileNameRaw || fallbackId).trim();
    const baseName = path.posix.basename(storagePath || fileName);
    const stem = sanitizeReportStem(path.posix.parse(baseName).name);
    if (stem) {
      stemCandidates.add(stem);
    }
  }

  return Array.from(stemCandidates);
}

function getAiOutputObjectMetadataValue(metadata = {}, ...keys) {
  if (!metadata || typeof metadata !== "object") {
    return "";
  }

  for (const key of keys) {
    const value = String(metadata[key] || "").trim();
    if (value) {
      return value;
    }
  }

  return "";
}

async function loadAdminUploadWorkingCopy(documentSnapshot) {
  const data = documentSnapshot.data() || {};
  const storagePath = String(data.editable_working_copy_path || "").trim();

  if (!storagePath) {
    return null;
  }

  const bucketName = getAdminUploadWorkingCopyBucketName(data);
  const bucket = getStorageBucket(bucketName);

  try {
    const [buffer] = await bucket.file(storagePath).download();
    return {
      storagePath,
      bucketName: bucket.name,
      text: normalizeEditableText(buffer.toString("utf8")),
      updatedAt: toIsoString(data.editable_working_copy_updated_at),
      updatedBy: data.editable_working_copy_updated_by || null,
      hasSavedCopy: true,
      message:
        "Edits are saved as a working copy for this upload. The original uploaded file stays unchanged.",
    };
  } catch (downloadError) {
    if (downloadError?.code === 404) {
      return {
        storagePath,
        bucketName: bucket.name,
        text: "",
        updatedAt: toIsoString(data.editable_working_copy_updated_at),
        updatedBy: data.editable_working_copy_updated_by || null,
        hasSavedCopy: false,
        missing: true,
        message:
          "A saved working copy was expected for this upload, but the stored edit file could not be found. Showing a fresh extracted copy instead.",
      };
    }
    throw downloadError;
  }
}

async function buildAdminUploadEditablePayload(documentSnapshot) {
  const data = documentSnapshot.data() || {};
  const fileName =
    String(data.file_name || "").trim() ||
    path.posix.basename(String(data.storage_path || "").trim()) ||
    documentSnapshot.id;
  const extension = getFileExtension(fileName);
  const savedCopy = await loadAdminUploadWorkingCopy(documentSnapshot);

  if (savedCopy && !savedCopy.missing) {
    return {
      uploadId: documentSnapshot.id,
      fileName,
      sourceExtension: extension,
      editable: true,
      editorType: "text",
      text: savedCopy.text,
      message: savedCopy.message,
      hasSavedCopy: true,
      updatedAt: savedCopy.updatedAt,
      updatedBy: savedCopy.updatedBy,
      analysisSourceMode: data.analysis_source_mode || "original",
    };
  }

  const source = await downloadAdminUploadSource(documentSnapshot);
  const derived = await buildAdminUploadEditableSource(source);
  const messageParts = [savedCopy?.message, derived.message]
    .map((value) => String(value || "").trim())
    .filter(Boolean);

  return {
    uploadId: documentSnapshot.id,
    fileName: source.fileName,
    sourceExtension: source.extension,
    editable: derived.editable,
    editorType: derived.editorType,
    text: derived.text,
    message: messageParts.join(" "),
    hasSavedCopy: false,
    updatedAt: null,
    updatedBy: null,
    analysisSourceMode: data.analysis_source_mode || "original",
  };
}

async function persistAdminUploadWorkingCopy(
  documentRef,
  documentSnapshot,
  { text, user },
) {
  const data = documentSnapshot.data() || {};
  const normalizedText = normalizeEditableText(text);
  const buffer = Buffer.from(normalizedText, "utf8");

  if (!normalizedText.trim()) {
    const error = new Error(
      "The working copy is empty. Add some content before saving.",
    );
    error.code = "empty-working-copy";
    throw error;
  }

  if (buffer.length > MAX_EDITABLE_WORKING_COPY_BYTES) {
    const error = new Error("The working copy is too large to save.");
    error.code = "working-copy-too-large";
    throw error;
  }

  const bucketName = getAdminUploadWorkingCopyBucketName(data);
  const bucket = getStorageBucket(bucketName);
  const storagePath = buildAdminUploadWorkingCopyStoragePath(documentRef.id);

  await bucket.file(storagePath).save(buffer, {
    resumable: false,
    contentType: "text/plain; charset=utf-8",
    metadata: {
      metadata: {
        uploadId: documentRef.id,
        editedByUid: user?.uid || "",
        editedByEmail: user?.email || "",
        sourceFileName: String(data.file_name || ""),
      },
    },
  });

  await documentRef.set(
    {
      editable_working_copy_path: storagePath,
      editable_working_copy_bucket_name: bucket.name,
      editable_working_copy_updated_at:
        admin.firestore.FieldValue.serverTimestamp(),
      editable_working_copy_updated_by: user?.email || null,
      editable_working_copy_char_count: normalizedText.length,
      updated_at: admin.firestore.FieldValue.serverTimestamp(),
      updated_by: user?.email || null,
    },
    { merge: true },
  );

  return {
    storagePath,
    bucketName: bucket.name,
    text: normalizedText,
    sizeBytes: buffer.length,
  };
}

async function deleteAdminUploadWorkingCopy(documentSnapshot) {
  if (!documentSnapshot?.exists) {
    return {
      deleted: false,
      storagePath: null,
      bucketName: null,
    };
  }

  const data = documentSnapshot.data() || {};
  const storagePath = String(data.editable_working_copy_path || "").trim();

  if (!storagePath) {
    return {
      deleted: false,
      storagePath: null,
      bucketName: null,
    };
  }

  const bucketName = getAdminUploadWorkingCopyBucketName(data);
  const bucket = getStorageBucket(bucketName);

  try {
    await bucket.file(storagePath).delete({ ignoreNotFound: true });
  } catch (deleteError) {
    console.error("Error deleting admin upload working copy:", deleteError);
  }

  return {
    deleted: true,
    storagePath,
    bucketName: bucket.name,
  };
}

function escapeDocxXml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function buildMinimalDocxDocumentXml(text = "") {
  const normalizedText = normalizeEditableText(text);
  const lines = normalizedText.split("\n");
  const paragraphs = lines.length
    ? lines
        .map((line) => {
          if (!line) {
            return "<w:p/>";
          }

          return `<w:p><w:r><w:t xml:space="preserve">${escapeDocxXml(line)}</w:t></w:r></w:p>`;
        })
        .join("")
    : "<w:p/>";

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:wpc="http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:wp14="http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:w10="urn:schemas-microsoft-com:office:word" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml" xmlns:w16cex="http://schemas.microsoft.com/office/word/2018/wordml/cex" xmlns:w16cid="http://schemas.microsoft.com/office/word/2016/wordml/cid" xmlns:w16="http://schemas.microsoft.com/office/word/2018/wordml" xmlns:w16du="http://schemas.microsoft.com/office/word/2023/wordml/word16du" xmlns:w16sdtdh="http://schemas.microsoft.com/office/word/2020/wordml/sdtdatahash" xmlns:w16sdtfl="http://schemas.microsoft.com/office/word/2024/wordml/sdtformatlock" xmlns:w16se="http://schemas.microsoft.com/office/word/2015/wordml/symex" mc:Ignorable="w14 w15 w16se w16cid w16 w16cex w16sdtdh w16sdtfl w16du wp14"><w:body>${paragraphs}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let shift = 0; shift < 8; shift += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function computeCrc32(buffer) {
  let crc = 0xffffffff;
  for (const value of buffer) {
    crc = CRC32_TABLE[(crc ^ value) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZipDosTimestamp(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  return {
    time:
      ((date.getHours() & 0x1f) << 11) |
      ((date.getMinutes() & 0x3f) << 5) |
      Math.floor(date.getSeconds() / 2),
    date:
      (((year - 1980) & 0x7f) << 9) |
      (((date.getMonth() + 1) & 0x0f) << 5) |
      (date.getDate() & 0x1f),
  };
}

function buildStoredZipBuffer(entries = []) {
  const localParts = [];
  const centralParts = [];
  const timestamp = buildZipDosTimestamp(new Date());
  let offset = 0;

  for (const entry of entries) {
    const nameBuffer = Buffer.from(String(entry.name || ""), "utf8");
    const dataBuffer = Buffer.isBuffer(entry.data)
      ? entry.data
      : Buffer.from(String(entry.data || ""), "utf8");
    const crc32 = computeCrc32(dataBuffer);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(timestamp.time, 10);
    localHeader.writeUInt16LE(timestamp.date, 12);
    localHeader.writeUInt32LE(crc32, 14);
    localHeader.writeUInt32LE(dataBuffer.length, 18);
    localHeader.writeUInt32LE(dataBuffer.length, 22);
    localHeader.writeUInt16LE(nameBuffer.length, 26);
    localHeader.writeUInt16LE(0, 28);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(timestamp.time, 12);
    centralHeader.writeUInt16LE(timestamp.date, 14);
    centralHeader.writeUInt32LE(crc32, 16);
    centralHeader.writeUInt32LE(dataBuffer.length, 20);
    centralHeader.writeUInt32LE(dataBuffer.length, 24);
    centralHeader.writeUInt16LE(nameBuffer.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    localParts.push(localHeader, nameBuffer, dataBuffer);
    centralParts.push(centralHeader, nameBuffer);
    offset += localHeader.length + nameBuffer.length + dataBuffer.length;
  }

  const centralDirectoryOffset = offset;
  const centralDirectoryBuffer = Buffer.concat(centralParts);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(entries.length, 8);
  endRecord.writeUInt16LE(entries.length, 10);
  endRecord.writeUInt32LE(centralDirectoryBuffer.length, 12);
  endRecord.writeUInt32LE(centralDirectoryOffset, 16);
  endRecord.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirectoryBuffer, endRecord]);
}

function buildMinimalDocxBuffer(text = "") {
  const documentXml = buildMinimalDocxDocumentXml(text);
  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;
  const relationshipsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  return buildStoredZipBuffer([
    {
      name: "[Content_Types].xml",
      data: Buffer.from(contentTypesXml, "utf8"),
    },
    {
      name: "_rels/.rels",
      data: Buffer.from(relationshipsXml, "utf8"),
    },
    {
      name: "word/document.xml",
      data: Buffer.from(documentXml, "utf8"),
    },
  ]);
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
  return bucketName
    ? admin.storage().bucket(bucketName)
    : admin.storage().bucket();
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

function isAiMappingOutputError(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return false;
  }

  return (
    String(payload.status || "")
      .trim()
      .toLowerCase() === "error"
  );
}

function getAiMappingOutputErrorMessage(payload) {
  if (!isAiMappingOutputError(payload)) {
    return null;
  }

  return (
    String(payload.error || "").trim() || "AI mapping output reported an error."
  );
}

function isUsableAiMappingReport(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return false;
  }

  if (isAiMappingOutputError(payload)) {
    return false;
  }

  if (Object.prototype.hasOwnProperty.call(payload, "matched_standards")) {
    return Array.isArray(payload.matched_standards);
  }

  return Boolean(String(payload.course || "").trim());
}

function normalizeSyllabusReviewStatus(
  value,
  fallback = SYLLABUS_REVIEW_PENDING,
) {
  const normalized = String(value || "")
    .trim()
    .toLowerCase();
  return VALID_SYLLABUS_REVIEW_STATUSES.has(normalized) ? normalized : fallback;
}

function normalizeAiEvidenceEntry(entry, index = 0) {
  const chunkId =
    String(entry?.chunk_id || "").trim() ||
    `c${String(index + 1).padStart(3, "0")}`;
  const quote = String(entry?.quote || "").trim();

  if (!chunkId && !quote) {
    return null;
  }

  return {
    chunk_id: chunkId,
    quote,
  };
}

function normalizeAiMatchedStandardEntry(entry, index = 0) {
  const code = String(entry?.code || "").trim();
  const description = String(entry?.description || "").trim();
  const rawConfidence = String(entry?.confidence || "")
    .trim()
    .toLowerCase();
  const confidence = rawConfidence || "unknown";
  const rationale = String(entry?.rationale || "").trim();
  const evidence = Array.isArray(entry?.evidence)
    ? entry.evidence
        .map((item, evidenceIndex) =>
          normalizeAiEvidenceEntry(item, evidenceIndex),
        )
        .filter(Boolean)
    : [];

  if (!code && !description && !rationale && evidence.length === 0) {
    return null;
  }

  return {
    code,
    description,
    confidence,
    evidence,
    rationale,
  };
}

function normalizeAiMatchedStandards(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry, index) => normalizeAiMatchedStandardEntry(entry, index))
    .filter(Boolean);
}

function buildAiMatchedStandardFingerprint(standard = {}) {
  const normalized = normalizeAiMatchedStandardEntry(standard, 0);
  if (!normalized) return "";

  return JSON.stringify({
    code: normalized.code || "",
    description: normalized.description || "",
    confidence: normalized.confidence || "",
    rationale: normalized.rationale || "",
    evidence: Array.isArray(normalized.evidence)
      ? normalized.evidence.map((entry) => ({
          chunk_id: String(entry?.chunk_id || "").trim(),
          quote: String(entry?.quote || "").trim(),
        }))
      : [],
  });
}

function buildAiMappingDifferencePayload(
  currentStandards = [],
  draftStandards = [],
) {
  const currentMap = new Map();
  const draftMap = new Map();

  for (const standard of normalizeAiMatchedStandards(currentStandards)) {
    const code = String(standard.code || "")
      .trim()
      .toUpperCase();
    if (!code || currentMap.has(code)) continue;
    currentMap.set(code, standard);
  }

  for (const standard of normalizeAiMatchedStandards(draftStandards)) {
    const code = String(standard.code || "")
      .trim()
      .toUpperCase();
    if (!code || draftMap.has(code)) continue;
    draftMap.set(code, standard);
  }

  const allCodes = Array.from(
    new Set([...currentMap.keys(), ...draftMap.keys()]),
  ).sort((a, b) => a.localeCompare(b));

  const differences = [];
  const summary = {
    added: 0,
    removed: 0,
    changed: 0,
    unchanged: 0,
  };

  for (const code of allCodes) {
    const current = currentMap.get(code) || null;
    const draft = draftMap.get(code) || null;

    let status = "unchanged";
    if (!current && draft) {
      status = "added";
      summary.added += 1;
    } else if (current && !draft) {
      status = "removed";
      summary.removed += 1;
    } else if (
      current &&
      draft &&
      buildAiMatchedStandardFingerprint(current) !==
        buildAiMatchedStandardFingerprint(draft)
    ) {
      status = "changed";
      summary.changed += 1;
    } else {
      summary.unchanged += 1;
    }

    differences.push({
      code,
      status,
      current,
      draft,
    });
  }

  return {
    differences,
    summary,
  };
}

function normalizeAiReportForApproval(report) {
  return {
    course: String(report?.course || "").trim(),
    matched_standards: normalizeAiMatchedStandards(report?.matched_standards),
    standards_set_id: String(report?.standards_set_id || "").trim() || null,
    standards_set_name: String(report?.standards_set_name || "").trim() || null,
    standards_set_year: normalizeCapteStandardsYear(
      report?.standards_set_year,
      null,
    ),
  };
}

function normalizeSyllabusCourseText(value = "") {
  return String(value || "")
    .replace(/\.[^.]+$/g, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildSyllabusCourseId(prefix = "", courseNumber = "") {
  if (!prefix || !courseNumber) return null;
  return `${String(prefix).toUpperCase()} ${courseNumber}`;
}

function normalizeSyllabusCourseId(value = "", fallback = null) {
  const normalized = normalizeSyllabusCourseText(value);
  if (!normalized) return fallback;

  const match = normalized.match(
    /\b([A-Za-z]{2,4})\s*[-_ ]?(\d{3})(?:\s*[-_ ]?\d{2})?\b/i,
  );
  if (match) {
    return buildSyllabusCourseId(match[1], match[2]);
  }

  return fallback || normalized.toUpperCase();
}

function normalizeSyllabusSectionId(value = "", fallback = null) {
  const normalized = normalizeSyllabusCourseText(value);
  if (!normalized) return fallback;

  const match = normalized.match(
    /\b([A-Za-z]{2,4})\s*[-_ ]?(\d{3})(?:\s*[-_ ]?(\d{2}))?\b/i,
  );
  if (match) {
    const courseId = buildSyllabusCourseId(match[1], match[2]);
    return match[3] ? `${courseId}-${match[3]}` : courseId;
  }

  return fallback || normalized;
}

function normalizeSyllabusCourseName(value = "", fallback = null) {
  const normalized = normalizeSyllabusCourseText(value);
  return normalized || fallback || null;
}

function normalizeProgramYear(value = null, fallback = null) {
  if (value === null || value === undefined || String(value).trim() === "") {
    return fallback ?? null;
  }

  const normalized = String(value).trim().toLowerCase();
  const parsed = Number.parseInt(normalized.replace(/[^\d]/g, ""), 10);

  if (!Number.isNaN(parsed) && [1, 2, 3].includes(parsed)) {
    return parsed;
  }

  if (/\bfirst\b/.test(normalized)) return 1;
  if (/\bsecond\b/.test(normalized)) return 2;
  if (/\bthird\b/.test(normalized)) return 3;

  return fallback ?? null;
}

async function findRegisteredCourseRecordByCourseId(courseId = "") {
  const normalizedCourseId = normalizeSyllabusCourseId(courseId, null);
  if (!normalizedCourseId) {
    return null;
  }

  const snapshot = await getDb().collection("Courses_Objectives").get();

  for (const doc of snapshot.docs) {
    const data = doc.data() || {};
    const storedCourseId = normalizeSyllabusCourseId(
      data.CourseID || data.course_id || doc.id,
      null,
    );

    if (storedCourseId !== normalizedCourseId) {
      continue;
    }

    return {
      id: doc.id,
      ...data,
      CourseID: storedCourseId,
      CourseName: normalizeSyllabusCourseName(data.CourseName, null),
      Timeline: normalizeSyllabusSemester(data.Timeline, null),
      Year: normalizeProgramYear(data.Year, null),
    };
  }

  return null;
}

function normalizeSyllabusSemester(value = "", fallback = null) {
  const normalized = normalizeSyllabusCourseText(value).toLowerCase();
  if (!normalized) return fallback || null;

  const summerPatterns = [
    /\bsummer\b/i,
    /\bsemester\s*iii\b/i,
    /\bsemester\s*3\b/i,
    /\bsemester\s*iv\b/i,
    /\bsemester\s*4\b/i,
    /\bsem\s*iii\b/i,
    /\bsem\s*3\b/i,
    /\bsem\s*iv\b/i,
    /\bsem\s*4\b/i,
    /\b(third|fourth)\s+semester\b/i,
  ];

  if (summerPatterns.some((pattern) => pattern.test(normalized))) {
    return SYLLABUS_SEMESTER_SUMMER;
  }

  const semesterTwoPatterns = [
    /\bsemester\s*ii\b/i,
    /\bsemester\s*2\b/i,
    /\bsem\s*ii\b/i,
    /\bsem\s*2\b/i,
    /\bsecond\s+semester\b/i,
    /\b(winter|spring)\b/i,
  ];

  if (semesterTwoPatterns.some((pattern) => pattern.test(normalized))) {
    return SYLLABUS_SEMESTER_TWO;
  }

  const semesterOnePatterns = [
    /\bsemester\s*i\b/i,
    /\bsemester\s*1\b/i,
    /\bsem\s*i\b/i,
    /\bsem\s*1\b/i,
    /\bfirst\s+semester\b/i,
    /\bfall\b/i,
    /\bautumn\b/i,
  ];

  if (semesterOnePatterns.some((pattern) => pattern.test(normalized))) {
    return SYLLABUS_SEMESTER_ONE;
  }

  return fallback || null;
}

function deriveSyllabusSemesterFromText(...values) {
  for (const value of values) {
    const normalized = normalizeSyllabusSemester(value);
    if (normalized) {
      return normalized;
    }
  }

  return null;
}

async function deriveSyllabusSemesterFromUploadSource(uploadData = {}) {
  const fileName = String(uploadData?.file_name || "").trim();
  const storagePath = String(uploadData?.storage_path || "").trim();
  const bucketName = String(uploadData?.bucket_name || "").trim();
  const extension = getFileExtension(fileName || storagePath);

  if (!storagePath || extension !== "pdf") {
    return deriveSyllabusSemesterFromText(fileName, storagePath);
  }

  try {
    const bucket = bucketName
      ? admin.storage().bucket(bucketName)
      : admin.storage().bucket();
    const file = bucket.file(storagePath);
    const [buffer] = await file.download();
    const pages = await extractPdfPagesWithPdfParse(buffer);
    const leadingText = pages
      .slice(0, 2)
      .map((page) => String(page?.text || "").trim())
      .filter(Boolean)
      .join("\n");

    return (
      deriveSyllabusSemesterFromText(leadingText, fileName, storagePath) || null
    );
  } catch (error) {
    console.error(
      `Unable to derive syllabus semester from source file ${storagePath}:`,
      error,
    );
    return deriveSyllabusSemesterFromText(fileName, storagePath);
  }
}

async function lookupSyllabusSemesterFromCourses(courseId = "") {
  const normalizedCourseId = normalizeSyllabusCourseId(courseId, null);
  if (!normalizedCourseId) return null;

  try {
    const directSnapshot = await getDb()
      .collection("Courses_Objectives")
      .doc(normalizedCourseId)
      .get();

    if (directSnapshot.exists) {
      const directData = directSnapshot.data() || {};
      const directSemester = normalizeSyllabusSemester(
        directData.Timeline || directData.semester,
      );
      if (directSemester) return directSemester;
    }

    const querySnapshot = await getDb()
      .collection("Courses_Objectives")
      .where("CourseID", "==", normalizedCourseId)
      .limit(1)
      .get();

    if (!querySnapshot.empty) {
      const queryData = querySnapshot.docs[0]?.data() || {};
      return normalizeSyllabusSemester(
        queryData.Timeline || queryData.semester,
        null,
      );
    }
  } catch (error) {
    console.error(
      `Unable to look up syllabus semester for course ${normalizedCourseId}:`,
      error,
    );
  }

  return null;
}

async function resolveSyllabusSemester({
  semester = "",
  sourceCourse = "",
  fileName = "",
  storagePath = "",
  courseId = "",
  courseName = "",
  documentText = "",
} = {}) {
  const explicitSemester = normalizeSyllabusSemester(semester);
  if (explicitSemester) {
    return explicitSemester;
  }

  const sourceSemester = deriveSyllabusSemesterFromText(documentText);
  if (sourceSemester) {
    return sourceSemester;
  }

  const courseSemester = await lookupSyllabusSemesterFromCourses(courseId);
  if (courseSemester) {
    return courseSemester;
  }

  return deriveSyllabusSemesterFromText(
    sourceCourse,
    fileName,
    storagePath,
    courseName,
    courseId,
  );
}

function deriveCourseIdentityForSyllabusMapping(
  sourceCourse = "",
  fileName = "",
) {
  const source = normalizeSyllabusCourseText(sourceCourse);
  const fallbackStem = normalizeSyllabusCourseText(fileName);

  const candidates = [source, fallbackStem].filter(Boolean);
  const patterns = [
    /\b(PT)\s*[-_ ]?(\d{3})(?:\s*[-_ ]?(\d{2}))?\b/i,
    /\b([A-Za-z]{2,4})\s*[-_ ]?(\d{3})(?:\s*[-_ ]?(\d{2}))?\b/i,
  ];

  for (const candidate of candidates) {
    for (const pattern of patterns) {
      const match = candidate.match(pattern);
      if (!match) continue;

      const [, prefix, courseNumber, sectionNumber] = match;
      const courseId = buildSyllabusCourseId(prefix, courseNumber);
      const sectionId = sectionNumber
        ? `${courseId}-${sectionNumber}`
        : courseId;
      const titleCandidates = candidates
        .map((value) =>
          String(value || "")
            .replace(match[0], " ")
            .replace(/\b(syllabus|course outline|course packet)\b/gi, " ")
            .replace(/[_-]+/g, " ")
            .replace(/\s+/g, " ")
            .replace(/^[\s:;,\-–—]+|[\s:;,\-–—]+$/g, "")
            .trim(),
        )
        .filter(Boolean);
      const courseName = titleCandidates[0] || candidate;

      return {
        CourseID: courseId,
        SectionID: sectionId,
        CourseName: courseName,
        sourceLabel: candidate,
      };
    }
  }

  return {
    CourseID: source || fallbackStem || "Unknown Course",
    SectionID: source || fallbackStem || "Unknown Course",
    CourseName: source || fallbackStem || "Unknown Course",
    sourceLabel: source || fallbackStem || "Unknown Course",
  };
}

function getStoredSyllabusCourseIdentity(data = {}) {
  const derived = deriveCourseIdentityForSyllabusMapping(
    data.source_course,
    data.file_name,
  );

  const courseId = normalizeSyllabusCourseId(data.course_id, derived.CourseID);
  const sectionId = normalizeSyllabusSectionId(
    data.section_id,
    derived.SectionID || courseId,
  );
  const courseName = normalizeSyllabusCourseName(
    data.course_name,
    derived.CourseName,
  );

  return {
    CourseID: courseId,
    SectionID: sectionId || courseId,
    CourseName: courseName || derived.CourseName || courseId,
    sourceLabel: derived.sourceLabel,
  };
}

function buildSyllabusClientObjectives(matchedStandards = []) {
  return normalizeAiMatchedStandards(matchedStandards).map(
    (standard, index) => ({
      Description:
        String(standard.rationale || "").trim() ||
        String(standard.description || "").trim() ||
        `Approved syllabus mapping ${index + 1}`,
      CAPTEStandards: standard.code ? [standard.code] : [],
      matched_standard: {
        code: standard.code || "",
        description: standard.description || "",
        confidence: standard.confidence || "unknown",
        rationale: standard.rationale || "",
        evidence: Array.isArray(standard.evidence) ? standard.evidence : [],
      },
    }),
  );
}

function buildApprovedSyllabusClientMappingDoc(approvalId, approvalData = {}) {
  const identity = getStoredSyllabusCourseIdentity(approvalData);
  const matchedStandards = normalizeAiMatchedStandards(
    approvalData.matched_standards,
  );
  const programYear = normalizeProgramYear(
    approvalData.year ?? approvalData.Year,
    null,
  );
  const semester = normalizeSyllabusSemester(
    approvalData.semester || approvalData.Timeline,
    deriveSyllabusSemesterFromText(
      approvalData.source_course,
      approvalData.file_name,
      approvalData.upload_storage_path,
      identity.CourseName,
      identity.CourseID,
    ),
  );

  return {
    CourseID: identity.CourseID,
    SectionID: identity.SectionID,
    CourseName: identity.CourseName,
    Timeline: semester,
    Year: programYear,
    year: programYear,
    semester,
    Objectives: buildSyllabusClientObjectives(matchedStandards),
    matched_standards: matchedStandards,
    review_status: SYLLABUS_REVIEW_APPROVED,
    mapping_source: "approved_syllabus_ai",
    source_approval_id: approvalId,
    source_upload_id: approvalData.upload_id || approvalId,
    source_course: approvalData.source_course || identity.sourceLabel,
    file_name: approvalData.file_name || null,
    upload_storage_path: approvalData.upload_storage_path || null,
    source_output_path: approvalData.source_output_path || null,
    source_output_updated_at: approvalData.source_output_updated_at || null,
    standards_set_id: approvalData.standards_set_id || null,
    standards_set_name: approvalData.standards_set_name || null,
    standards_set_year: approvalData.standards_set_year || null,
    uploaded_by_email: approvalData.uploaded_by_email || null,
    uploaded_by_uid: approvalData.uploaded_by_uid || null,
    uploaded_at: approvalData.uploaded_at || null,
  };
}

async function upsertApprovedSyllabusClientMapping(
  approvalId,
  approvalData,
  actorEmail,
) {
  const docRef = getDb()
    .collection(CLIENT_MAPPINGS_SYLLABUS_COLLECTION)
    .doc(approvalId);
  const existingSnapshot = await docRef.get();
  const payload = buildApprovedSyllabusClientMappingDoc(
    approvalId,
    approvalData,
  );

  if (existingSnapshot.exists) {
    await docRef.set(
      {
        ...payload,
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_by: actorEmail || "system",
      },
      { merge: true },
    );
  } else {
    await docRef.set({
      ...payload,
      created_at: admin.firestore.FieldValue.serverTimestamp(),
      created_by: actorEmail || "system",
      updated_at: admin.firestore.FieldValue.serverTimestamp(),
      updated_by: actorEmail || "system",
    });
  }
}

async function deleteApprovedSyllabusClientMapping(approvalId) {
  if (!approvalId) return;
  await getDb()
    .collection(CLIENT_MAPPINGS_SYLLABUS_COLLECTION)
    .doc(String(approvalId))
    .delete()
    .catch((error) => {
      console.error(
        `Error deleting approved syllabus client mapping ${approvalId}:`,
        error,
      );
    });
}

function hashAiApprovalReport(report) {
  return createHash("sha256")
    .update(JSON.stringify(report || {}))
    .digest("hex");
}

function serializeSyllabusApprovalSnapshot(snapshot) {
  if (!snapshot?.exists) return null;

  const data = snapshot.data() || {};
  const identity = getStoredSyllabusCourseIdentity(data);
  const semester = normalizeSyllabusSemester(
    data.semester || data.Timeline,
    deriveSyllabusSemesterFromText(
      data.source_course,
      data.file_name,
      data.upload_storage_path,
      identity.CourseName,
      identity.CourseID,
    ),
  );
  return {
    id: snapshot.id,
    uploadId: String(data.upload_id || snapshot.id),
    course: String(data.source_course || "").trim() || null,
    courseId: identity.CourseID || null,
    sectionId: identity.SectionID || null,
    courseName: identity.CourseName || null,
    year: normalizeProgramYear(data.year ?? data.Year, null),
    semester: semester || null,
    reviewStatus: normalizeSyllabusReviewStatus(data.review_status),
    matchedStandards: normalizeAiMatchedStandards(data.matched_standards),
    originalMatchedStandards: normalizeAiMatchedStandards(
      data.original_matched_standards,
    ),
    sourceOutputPath: String(data.source_output_path || "").trim() || null,
    sourceOutputUpdatedAt: toIsoString(data.source_output_updated_at),
    createdAt: toIsoString(data.created_at),
    createdBy: data.created_by || null,
    updatedAt: toIsoString(data.updated_at),
    updatedBy: data.updated_by || null,
    reviewedAt: toIsoString(
      data.reviewed_at || data.approved_at || data.denied_at,
    ),
    reviewedBy: data.reviewed_by || data.approved_by || data.denied_by || null,
    approvedAt: toIsoString(data.approved_at),
    approvedBy: data.approved_by || null,
    deniedAt: toIsoString(data.denied_at),
    deniedBy: data.denied_by || null,
  };
}

async function syncSyllabusApprovalDoc({
  uploadId,
  uploadData,
  report,
  outputPath,
  outputUpdatedAt,
  actorEmail,
}) {
  const normalizedReport = normalizeAiReportForApproval(report);
  const reportHash = hashAiApprovalReport(normalizedReport);
  const docRef = getDb().collection(SYLLABUS_APPROVAL_COLLECTION).doc(uploadId);
  const existingSnapshot = await docRef.get();
  const existingData = existingSnapshot.exists
    ? existingSnapshot.data() || {}
    : {};

  const normalizedOutputPath = String(outputPath || "").trim() || null;
  const normalizedOutputUpdatedAt =
    String(outputUpdatedAt || "").trim() || null;
  const existingOutputPath =
    String(existingData.source_output_path || "").trim() || null;
  const existingOutputUpdatedAt =
    String(existingData.source_output_updated_at || "").trim() || null;
  const sourceChanged =
    !existingSnapshot.exists ||
    String(existingData.source_report_hash || "") !== reportHash ||
    existingOutputPath !== normalizedOutputPath ||
    existingOutputUpdatedAt !== normalizedOutputUpdatedAt;

  const basePayload = {
    upload_id: uploadId,
    file_name: String(uploadData?.file_name || "").trim() || null,
    upload_storage_path: String(uploadData?.storage_path || "").trim() || null,
    upload_bucket_name: String(uploadData?.bucket_name || "").trim() || null,
    uploaded_by_email: uploadData?.uploaded_by_email || null,
    uploaded_by_uid: uploadData?.uploaded_by_uid || null,
    uploaded_at: uploadData?.uploaded_at || null,
    source_course: normalizedReport.course || null,
    standards_set_id: normalizedReport.standards_set_id || null,
    standards_set_name: normalizedReport.standards_set_name || null,
    standards_set_year: normalizedReport.standards_set_year || null,
    source_report_hash: reportHash,
    source_output_path: normalizedOutputPath,
    source_output_updated_at: normalizedOutputUpdatedAt,
    last_synced_at: admin.firestore.FieldValue.serverTimestamp(),
    last_synced_by: actorEmail || "system",
  };
  const derivedIdentity = deriveCourseIdentityForSyllabusMapping(
    normalizedReport.course,
    uploadData?.file_name,
  );
  const existingSemester = normalizeSyllabusSemester(
    existingData.semester || existingData.Timeline,
    null,
  );
  const sourceDocumentSemesterContext =
    !existingSnapshot.exists || sourceChanged || !existingSemester
      ? await deriveSyllabusSemesterFromUploadSource(uploadData)
      : null;
  const resolvedSemester =
    !existingSnapshot.exists || sourceChanged || !existingSemester
      ? await resolveSyllabusSemester({
          sourceCourse: normalizedReport.course,
          fileName: uploadData?.file_name,
          storagePath: uploadData?.storage_path,
          courseId: derivedIdentity.CourseID,
          courseName: derivedIdentity.CourseName,
          documentText: sourceDocumentSemesterContext,
        })
      : existingSemester;

  if (!existingSnapshot.exists) {
    await docRef.set({
      ...basePayload,
      course_id: derivedIdentity.CourseID,
      section_id: derivedIdentity.SectionID,
      course_name: derivedIdentity.CourseName,
      semester: resolvedSemester || null,
      review_status: SYLLABUS_REVIEW_PENDING,
      matched_standards: normalizedReport.matched_standards,
      original_matched_standards: normalizedReport.matched_standards,
      created_at: admin.firestore.FieldValue.serverTimestamp(),
      created_by: actorEmail || "system",
      updated_at: admin.firestore.FieldValue.serverTimestamp(),
      updated_by: actorEmail || "system",
    });
    await deleteApprovedSyllabusClientMapping(uploadId);
  } else if (sourceChanged) {
    await docRef.set(
      {
        ...basePayload,
        course_id: derivedIdentity.CourseID,
        section_id: derivedIdentity.SectionID,
        course_name: derivedIdentity.CourseName,
        semester: resolvedSemester || null,
        review_status: SYLLABUS_REVIEW_PENDING,
        matched_standards: normalizedReport.matched_standards,
        original_matched_standards: normalizedReport.matched_standards,
        reviewed_at: admin.firestore.FieldValue.delete(),
        reviewed_by: admin.firestore.FieldValue.delete(),
        approved_at: admin.firestore.FieldValue.delete(),
        approved_by: admin.firestore.FieldValue.delete(),
        denied_at: admin.firestore.FieldValue.delete(),
        denied_by: admin.firestore.FieldValue.delete(),
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_by: actorEmail || "system",
      },
      { merge: true },
    );
    await deleteApprovedSyllabusClientMapping(uploadId);
  } else {
    await docRef.set(
      {
        ...basePayload,
        ...(existingSemester || !resolvedSemester
          ? {}
          : {
              semester: resolvedSemester,
              updated_at: admin.firestore.FieldValue.serverTimestamp(),
              updated_by: actorEmail || "system",
            }),
      },
      { merge: true },
    );
  }

  const refreshedSnapshot = await docRef.get();
  return serializeSyllabusApprovalSnapshot(refreshedSnapshot);
}

function compareStorageObjects(a, b) {
  const aTime = Date.parse(a.updatedAt || a.createdAt || "");
  const bTime = Date.parse(b.updatedAt || b.createdAt || "");

  if (!Number.isNaN(aTime) && !Number.isNaN(bTime) && aTime !== bTime) {
    return aTime - bTime;
  }

  return String(a.name || "").localeCompare(String(b.name || ""));
}

async function getLatestAiOutputsByStem(bucket, prefix, targetStems = null) {
  const normalized = normalizePrefix(prefix);
  const [files] = await bucket.getFiles({
    prefix: normalized ? `${normalized}/` : undefined,
    autoPaginate: true,
  });

  const latestByStem = new Map();
  const allowedStems = Array.isArray(targetStems)
    ? new Set(
        targetStems.map((stem) => sanitizeReportStem(stem)).filter(Boolean),
      )
    : null;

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
    if (allowedStems && !allowedStems.has(stem)) continue;
    const existing = latestByStem.get(stem);

    if (!existing || compareStorageObjects(info, existing) > 0) {
      latestByStem.set(stem, info);
    }
  }

  return latestByStem;
}

async function getAiOutputCandidatesByStem(bucket, prefix, targetStems = null) {
  const normalized = normalizePrefix(prefix);
  const [files] = await bucket.getFiles({
    prefix: normalized ? `${normalized}/` : undefined,
    autoPaginate: true,
  });

  const candidatesByStem = new Map();
  const allowedStems = Array.isArray(targetStems)
    ? new Set(
        targetStems.map((stem) => sanitizeReportStem(stem)).filter(Boolean),
      )
    : null;

  for (const file of files) {
    const name = String(file.name || "");
    if (!name || !name.endsWith(".json")) continue;

    const stem = sanitizeReportStem(path.posix.basename(name, ".json"));
    if (allowedStems && !allowedStems.has(stem)) continue;

    const metadata = file.metadata || {};
    const info = {
      file,
      name,
      updatedAt: metadata.updated || null,
      createdAt: metadata.timeCreated || null,
    };
    const existing = candidatesByStem.get(stem) || [];
    existing.push(info);
    candidatesByStem.set(stem, existing);
  }

  for (const [stem, candidates] of candidatesByStem.entries()) {
    candidatesByStem.set(
      stem,
      candidates.sort((a, b) => compareStorageObjects(b, a)),
    );
  }

  return candidatesByStem;
}

async function selectPreferredAiOutput(outputCandidates = []) {
  const candidates = Array.isArray(outputCandidates) ? outputCandidates : [];
  let latestError = null;
  let latestParseError = null;

  for (const candidate of candidates) {
    try {
      const [buffer] = await candidate.file.download();
      const parsed = parseAiMappingOutput(buffer.toString("utf8"));

      if (isUsableAiMappingReport(parsed)) {
        return {
          outputInfo: candidate,
          report: parsed,
          reportError: null,
          outputError: latestError?.message || null,
          outputErrorPath: latestError?.path || null,
          outputErrorUpdatedAt: latestError?.updatedAt || null,
        };
      }

      const outputErrorMessage = getAiMappingOutputErrorMessage(parsed);
      if (outputErrorMessage && !latestError) {
        latestError = {
          message: outputErrorMessage,
          path: candidate.name,
          updatedAt: toIsoString(candidate.updatedAt || candidate.createdAt),
        };
        continue;
      }

      if (!latestParseError) {
        latestParseError =
          "AI mapping output JSON did not contain a usable syllabus mapping report.";
      }
    } catch (parseError) {
      if (!latestParseError) {
        latestParseError =
          parseError?.message || "Unable to parse AI mapping output JSON.";
      }
    }
  }

  return {
    outputInfo: latestError
      ? {
          name: latestError.path,
          updatedAt: latestError.updatedAt,
          createdAt: latestError.updatedAt,
        }
      : null,
    report: null,
    reportError: latestParseError,
    outputError: latestError?.message || null,
    outputErrorPath: latestError?.path || null,
    outputErrorUpdatedAt: latestError?.updatedAt || null,
  };
}

async function resolveAiMappingOutputFromFile(file, outputInfo = {}) {
  try {
    const [buffer] = await file.download();
    const parsed = parseAiMappingOutput(buffer.toString("utf8"));

    if (isUsableAiMappingReport(parsed)) {
      return {
        report: parsed,
        failureMessage: null,
        outputInfo,
      };
    }

    return {
      report: null,
      failureMessage:
        getAiMappingOutputErrorMessage(parsed) ||
        "AI mapping output JSON did not contain a usable syllabus mapping report.",
      outputInfo,
    };
  } catch (outputParseError) {
    return {
      report: null,
      failureMessage:
        outputParseError?.message || "Unable to parse AI mapping output JSON.",
      outputInfo,
    };
  }
}

async function findAdminUploadSnapshotForAiOutput({
  outputPath = "",
  metadata = {},
} = {}) {
  const uploadId = getAiOutputObjectMetadataValue(
    metadata,
    "admin_upload_doc_id",
    "adminUploadDocId",
  );

  if (uploadId) {
    const directSnapshot = await getDb()
      .collection("Admin_Uploads")
      .doc(uploadId)
      .get();
    if (directSnapshot.exists) {
      return directSnapshot;
    }
  }

  const reportStem = sanitizeReportStem(
    path.posix.basename(String(outputPath || ""), ".json"),
  );
  if (!reportStem) {
    return null;
  }

  const uploadsSnapshot = await getDb()
    .collection("Admin_Uploads")
    .orderBy("uploaded_at", "desc")
    .limit(250)
    .get();

  return (
    uploadsSnapshot.docs.find((doc) =>
      collectAdminUploadReportStems(doc.data() || {}, doc.id).includes(
        reportStem,
      ),
    ) || null
  );
}

async function reconcileAdminUploadAnalysisState({
  documentSnapshot,
  report = null,
  failureMessage = null,
  outputInfo = null,
  actorEmail = "system",
}) {
  if (!documentSnapshot?.exists) {
    return {
      approval: null,
      analysisStatus: "missing_upload",
      analysisError: failureMessage || "Admin upload not found.",
      outputPath: String(outputInfo?.name || "").trim() || null,
      outputFileName: null,
      analysisUpdatedAt: toIsoString(
        outputInfo?.updatedAt || outputInfo?.createdAt,
      ),
    };
  }

  const data = documentSnapshot.data() || {};
  const outputPath = String(outputInfo?.name || "").trim() || null;
  const outputFileName = outputPath ? path.posix.basename(outputPath) : null;
  const analysisUpdatedAt = toIsoString(
    outputInfo?.updatedAt || outputInfo?.createdAt || data.analysis_updated_at,
  );
  const normalizedFailureMessage = String(failureMessage || "").trim() || null;
  const analysisStatus = report
    ? "completed"
    : normalizedFailureMessage
      ? "analysis_failed"
      : String(data.analysis_status || "").trim() || "unknown";
  const analysisError = report ? null : normalizedFailureMessage;

  let approval = null;
  if (report) {
    approval = await syncSyllabusApprovalDoc({
      uploadId: documentSnapshot.id,
      uploadData: data,
      report,
      outputPath,
      outputUpdatedAt: analysisUpdatedAt,
      actorEmail,
    });
  }

  const existingAnalysisStatus = String(data.analysis_status || "")
    .trim()
    .toLowerCase();
  const existingAnalysisError =
    String(data.analysis_error || "").trim() || null;
  const existingOperationName =
    String(data.analysis_operation_name || "").trim() || null;
  const existingAnalysisStoragePath =
    String(data.analysis_storage_path || "").trim() || null;
  const existingAnalysisFileName =
    String(data.analysis_file_name || "").trim() || null;
  const existingAnalysisUpdatedAt = toIsoString(data.analysis_updated_at);
  const shouldPersistState =
    existingAnalysisStatus !==
      String(analysisStatus || "")
        .trim()
        .toLowerCase() ||
    existingAnalysisError !== analysisError ||
    existingOperationName !== null ||
    existingAnalysisStoragePath !== outputPath ||
    existingAnalysisFileName !== outputFileName ||
    existingAnalysisUpdatedAt !== analysisUpdatedAt;

  if (shouldPersistState) {
    await documentSnapshot.ref.set(
      {
        analysis_status: analysisStatus,
        analysis_error: analysisError,
        analysis_operation_name: null,
        analysis_storage_path: outputPath,
        analysis_file_name: outputFileName,
        analysis_updated_at: analysisUpdatedAt
          ? admin.firestore.Timestamp.fromDate(new Date(analysisUpdatedAt))
          : admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
  }

  return {
    approval,
    analysisStatus,
    analysisError,
    outputPath,
    outputFileName,
    analysisUpdatedAt,
  };
}

async function reconcileAdminUploadPreviewAnalysisState({
  documentSnapshot,
  report = null,
  failureMessage = null,
  outputInfo = null,
}) {
  if (!documentSnapshot?.exists) {
    return {
      analysisStatus: "missing_upload",
      analysisError: failureMessage || "Admin upload not found.",
      outputPath: String(outputInfo?.name || "").trim() || null,
      outputFileName: null,
      analysisUpdatedAt: toIsoString(
        outputInfo?.updatedAt || outputInfo?.createdAt,
      ),
    };
  }

  const data = documentSnapshot.data() || {};
  const outputPath = String(outputInfo?.name || "").trim() || null;
  const outputFileName = outputPath ? path.posix.basename(outputPath) : null;
  const analysisUpdatedAt = toIsoString(
    outputInfo?.updatedAt ||
      outputInfo?.createdAt ||
      data.preview_analysis_updated_at,
  );
  const normalizedFailureMessage = String(failureMessage || "").trim() || null;
  const analysisStatus = report
    ? "completed"
    : normalizedFailureMessage
      ? "analysis_failed"
      : String(data.preview_analysis_status || "").trim() || "not_started";
  const analysisError = report ? null : normalizedFailureMessage;

  const existingAnalysisStatus = String(data.preview_analysis_status || "")
    .trim()
    .toLowerCase();
  const existingAnalysisError =
    String(data.preview_analysis_error || "").trim() || null;
  const existingOperationName =
    String(data.preview_analysis_operation_name || "").trim() || null;
  const existingOutputPath =
    String(data.preview_output_path || "").trim() || null;
  const existingOutputUpdatedAt = toIsoString(data.preview_output_updated_at);
  const existingUpdatedAt = toIsoString(data.preview_analysis_updated_at);
  const shouldPersistState =
    existingAnalysisStatus !==
      String(analysisStatus || "")
        .trim()
        .toLowerCase() ||
    existingAnalysisError !== analysisError ||
    existingOperationName !== null ||
    existingOutputPath !== outputPath ||
    existingOutputUpdatedAt !== analysisUpdatedAt ||
    existingUpdatedAt !== analysisUpdatedAt;

  if (shouldPersistState) {
    await documentSnapshot.ref.set(
      {
        preview_analysis_status: analysisStatus,
        preview_analysis_error: analysisError,
        preview_analysis_operation_name: null,
        preview_output_path: outputPath,
        preview_output_file_name: outputFileName,
        preview_output_updated_at: analysisUpdatedAt
          ? admin.firestore.Timestamp.fromDate(new Date(analysisUpdatedAt))
          : admin.firestore.FieldValue.serverTimestamp(),
        preview_analysis_updated_at: analysisUpdatedAt
          ? admin.firestore.Timestamp.fromDate(new Date(analysisUpdatedAt))
          : admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
  }

  return {
    analysisStatus,
    analysisError,
    outputPath,
    outputFileName,
    analysisUpdatedAt,
  };
}

async function resolveCurrentAdminUploadMapping(documentSnapshot) {
  if (!documentSnapshot?.exists) {
    return null;
  }

  const uploadId = documentSnapshot.id;
  const data = documentSnapshot.data() || {};

  try {
    const approvalSnapshot = await getDb()
      .collection(SYLLABUS_APPROVAL_COLLECTION)
      .doc(uploadId)
      .get();
    const approval = serializeSyllabusApprovalSnapshot(approvalSnapshot);

    if (approval) {
      return {
        source: "review_copy",
        reviewStatus: approval.reviewStatus || null,
        course: approval.courseName || approval.course || null,
        matchedStandards: normalizeAiMatchedStandards(
          approval.matchedStandards,
        ),
        updatedAt: approval.updatedAt || approval.sourceOutputUpdatedAt || null,
        outputPath: approval.sourceOutputPath || null,
      };
    }
  } catch (approvalError) {
    console.error(
      `Unable to load current syllabus review copy for upload ${uploadId}:`,
      approvalError,
    );
  }

  const outputBucketName = getAiOutputBucketName(
    getAdminUploadAnalysisBucketName(data),
  );
  if (!outputBucketName) {
    return null;
  }

  try {
    const outputCandidatesByStem = await getAiOutputCandidatesByStem(
      getStorageBucket(outputBucketName),
      normalizePrefix(AI_ALIGNMENT_OUTPUT_PREFIX),
      collectAdminUploadReportStems(data, uploadId),
    );

    for (const reportStem of collectAdminUploadReportStems(data, uploadId)) {
      const resolvedOutput = await selectPreferredAiOutput(
        outputCandidatesByStem.get(reportStem) || [],
      );
      if (!resolvedOutput.report) {
        continue;
      }

      const normalizedReport = normalizeAiReportForApproval(
        resolvedOutput.report,
      );
      return {
        source: "current_output",
        reviewStatus: null,
        course: normalizedReport.course || null,
        matchedStandards: normalizedReport.matched_standards,
        updatedAt: toIsoString(
          resolvedOutput.outputInfo?.updatedAt ||
            resolvedOutput.outputInfo?.createdAt,
        ),
        outputPath: resolvedOutput.outputInfo?.name || null,
      };
    }
  } catch (reportError) {
    console.error(
      `Unable to load current AI mapping output for upload ${uploadId}:`,
      reportError,
    );
  }

  return {
    source: "none",
    reviewStatus: null,
    course: null,
    matchedStandards: [],
    updatedAt: null,
    outputPath: null,
  };
}

async function clearAdminUploadPreviewDerivedData(documentSnapshot) {
  if (!documentSnapshot?.exists) {
    return {
      deletedPreviewInput: false,
      deletedPreviewInputPath: null,
      deletedPreviewOutputCount: 0,
      deletedPreviewOutputPaths: [],
    };
  }

  const data = documentSnapshot.data() || {};
  const previewInputPath =
    String(data.preview_analysis_storage_path || "").trim() || null;
  const previewBucketName =
    String(data.preview_analysis_bucket_name || "").trim() ||
    getAdminUploadAnalysisBucketName(data);
  const previewOutputPath =
    String(data.preview_output_path || "").trim() || null;
  const previewPrefix = normalizePrefix(
    String(data.preview_output_prefix || "").trim() ||
      AI_ALIGNMENT_PREVIEW_OUTPUT_PREFIX,
  );
  const previewStem = sanitizeReportStem(
    path.posix.basename(
      previewOutputPath || previewInputPath || "",
      path.posix.extname(previewOutputPath || previewInputPath || ""),
    ),
  );

  if (previewInputPath) {
    try {
      await getStorageBucket(previewBucketName)
        .file(previewInputPath)
        .delete({ ignoreNotFound: true });
    } catch (deletePreviewInputError) {
      console.error(
        "Error deleting admin upload preview input file:",
        deletePreviewInputError,
      );
    }
  }

  const deletedPreviewOutputPaths = [];
  if (previewStem) {
    try {
      const previewOutputFiles = await getAiOutputFilesByStem(
        getStorageBucket(getAiOutputBucketName(previewBucketName)),
        previewPrefix,
        previewStem,
      );

      for (const file of previewOutputFiles) {
        const name = String(file.name || "").trim();
        try {
          await file.delete({ ignoreNotFound: true });
        } catch (deletePreviewOutputError) {
          console.error(
            `Error deleting preview output ${name}:`,
            deletePreviewOutputError,
          );
        }
        if (name) {
          deletedPreviewOutputPaths.push(name);
        }
      }
    } catch (listPreviewOutputsError) {
      console.error(
        "Error deleting admin upload preview output files:",
        listPreviewOutputsError,
      );
    }
  }

  return {
    deletedPreviewInput: Boolean(previewInputPath),
    deletedPreviewInputPath: previewInputPath,
    deletedPreviewOutputCount: deletedPreviewOutputPaths.length,
    deletedPreviewOutputPaths,
  };
}

async function getAiOutputFilesByStem(bucket, prefix, reportStem) {
  const normalized = normalizePrefix(prefix);
  const [files] = await bucket.getFiles({
    prefix: normalized ? `${normalized}/` : undefined,
    autoPaginate: true,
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
    const details =
      result.stderr?.trim() || result.stdout?.trim() || "Unknown error";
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

function getCustomGeminiApiKeyFromRequest(req) {
  return String(req.get(CUSTOM_GEMINI_API_KEY_HEADER) || "").trim();
}

async function triggerAiAlignmentJob({
  bucketName,
  storagePath,
  documentId,
  customGeminiApiKey = "",
  outputPrefix = AI_ALIGNMENT_OUTPUT_PREFIX,
}) {
  const projectId = getProjectId();
  if (!projectId) {
    throw new Error("Missing project id in function runtime environment");
  }

  const token = await getMetadataAccessToken();
  const jobUrl =
    `https://run.googleapis.com/v2/projects/${projectId}` +
    `/locations/${AI_ALIGNMENT_JOB_REGION}/jobs/${AI_ALIGNMENT_JOB_NAME}:run`;

  const outputBucket = process.env.AI_ALIGNMENT_OUTPUT_BUCKET || bucketName;
  const normalizedOutputPrefix = normalizePrefix(outputPrefix);
  const activeStandardsSet = await getActiveCapteStandardsSet();
  const standardsForAnalysis = await getCapteStandardsForMapping();

  if (!standardsForAnalysis.length) {
    throw new Error("No CAPTE standards are available for syllabus analysis.");
  }

  const envOverrides = [
    { name: "ADMIN_UPLOAD_BUCKET", value: bucketName },
    {
      name: "ADMIN_UPLOAD_PREFIX",
      value: normalizePrefix(AI_ALIGNMENT_INPUT_PREFIX),
    },
    { name: "GCS_OUTPUT_BUCKET", value: outputBucket },
    { name: "GCS_OUTPUT_PREFIX", value: normalizedOutputPrefix },
    {
      name: "CAPTE_STANDARDS_JSON",
      value: JSON.stringify(
        standardsForAnalysis.map((standard) => ({
          objective_code: standard.objective_code,
          objective_text: standard.objective_text,
        })),
      ),
    },
  ];

  if (activeStandardsSet?.id) {
    envOverrides.push(
      { name: "CAPTE_STANDARDS_SET_ID", value: String(activeStandardsSet.id) },
      {
        name: "CAPTE_STANDARDS_SET_NAME",
        value: String(activeStandardsSet.set_name || ""),
      },
      {
        name: "CAPTE_STANDARDS_SET_YEAR",
        value: String(activeStandardsSet.set_year || ""),
      },
    );
  }

  if (storagePath) {
    envOverrides.push({ name: "ADMIN_UPLOAD_TARGET_PATH", value: storagePath });
  }

  if (documentId) {
    envOverrides.push({ name: "ADMIN_UPLOAD_DOC_ID", value: documentId });
  }

  if (customGeminiApiKey) {
    envOverrides.push({
      name: "GEMINI_API_KEY_OVERRIDE",
      value: customGeminiApiKey,
    });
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
      error:
        details || `Cloud Run Job trigger failed (HTTP ${response.status})`,
    };
  }

  const payload = await response.json();
  return {
    ok: true,
    operationName: payload?.name || null,
  };
}

async function triggerAiAlignmentRerunForRemainingUploads(
  bucketName,
  { customGeminiApiKey = "" } = {},
) {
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
  const sourceBucketName =
    firstData.bucket_name || bucketName || getDefaultStorageBucketName();

  try {
    const triggerResult = await triggerAiAlignmentJob({
      bucketName: sourceBucketName,
      storagePath: "",
      documentId: "",
      customGeminiApiKey,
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

function buildAdminUploadStoragePath(fileName = "") {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const randomSuffix = Math.random().toString(36).slice(2, 10);
  const safeName = sanitizeFileName(fileName);
  const inputPrefix = normalizePrefix(AI_ALIGNMENT_INPUT_PREFIX);
  return `${inputPrefix}/${timestamp}_${randomSuffix}_${safeName}`;
}

function buildPromotedAdminUploadFileName(
  originalFileName = "",
  fallbackId = "upload",
) {
  const parsed = path.posix.parse(
    String(originalFileName || fallbackId).trim() || fallbackId,
  );
  const stem = parsed.name || fallbackId;
  return `${stem}.docx`;
}

async function triggerAiAlignmentForUploadDocument(
  documentRef,
  { customGeminiApiKey = "" } = {},
) {
  const documentSnapshot = await documentRef.get();
  if (!documentSnapshot.exists) {
    throw new Error("Admin upload not found.");
  }

  const data = documentSnapshot.data() || {};
  const bucketName = getAdminUploadAnalysisBucketName(data);
  const storagePath =
    String(data.analysis_storage_path || "").trim() ||
    String(data.storage_path || "").trim();

  if (!storagePath) {
    throw new Error(
      "This admin upload does not have a stored source file path.",
    );
  }

  let analysis = {
    status: "queued",
    operationName: null,
    error: null,
  };

  try {
    const triggerResult = await triggerAiAlignmentJob({
      bucketName,
      storagePath,
      documentId: documentRef.id,
      customGeminiApiKey,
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

  return analysis;
}

async function clearAdminUploadDerivedData(documentSnapshot) {
  if (!documentSnapshot?.exists) {
    throw new Error("Admin upload not found.");
  }

  const data = documentSnapshot.data() || {};
  const id = documentSnapshot.id;
  const sourceBucketName = getAdminUploadBucketName(data);
  const analysisBucketName = getAdminUploadAnalysisBucketName(data);
  const analysisStoragePath = String(data.analysis_storage_path || "").trim();
  const reportStems = collectAdminUploadReportStems(data, id);
  const outputBucketName = getAiOutputBucketName(
    sourceBucketName || analysisBucketName,
  );
  const outputBucket = outputBucketName
    ? admin.storage().bucket(outputBucketName)
    : admin.storage().bucket();
  const outputPrefix = normalizePrefix(AI_ALIGNMENT_OUTPUT_PREFIX);
  const approvalRef = getDb().collection(SYLLABUS_APPROVAL_COLLECTION).doc(id);
  const finalClientMappingRef = getDb()
    .collection(CLIENT_MAPPINGS_SYLLABUS_COLLECTION)
    .doc(id);
  let deletedApprovalDoc = false;
  let deletedFinalClientMappingDoc = false;
  const deletedOutputPaths = [];
  let deletedEditedAnalysisSource = false;

  try {
    const outputFiles = [];
    const seenOutputPaths = new Set();

    for (const reportStem of reportStems) {
      if (!reportStem) continue;
      const files = await getAiOutputFilesByStem(
        outputBucket,
        outputPrefix,
        reportStem,
      );
      for (const file of files) {
        if (seenOutputPaths.has(file.name)) continue;
        seenOutputPaths.add(file.name);
        outputFiles.push(file);
      }
    }

    await Promise.all(
      outputFiles.map(async (file) => {
        try {
          await file.delete({ ignoreNotFound: true });
          deletedOutputPaths.push(file.name);
        } catch (deleteOutputError) {
          console.error(
            `Error deleting AI output ${file.name}:`,
            deleteOutputError,
          );
        }
      }),
    );
  } catch (listOutputError) {
    console.error(
      "Error listing AI output files for cleanup:",
      listOutputError,
    );
  }

  try {
    const approvalSnapshot = await approvalRef.get();
    if (approvalSnapshot.exists) {
      await approvalRef.delete();
      deletedApprovalDoc = true;
    }
  } catch (approvalDeleteError) {
    console.error(
      `Error deleting syllabus approval doc ${approvalRef.path}:`,
      approvalDeleteError,
    );
  }

  try {
    const finalClientSnapshot = await finalClientMappingRef.get();
    if (finalClientSnapshot.exists) {
      await finalClientMappingRef.delete();
      deletedFinalClientMappingDoc = true;
    }
  } catch (finalClientMappingDeleteError) {
    console.error(
      `Error deleting approved syllabus client mapping ${finalClientMappingRef.path}:`,
      finalClientMappingDeleteError,
    );
  }

  if (
    analysisStoragePath &&
    analysisStoragePath !== String(data.storage_path || "").trim()
  ) {
    try {
      const analysisBucket = getStorageBucket(analysisBucketName);
      await analysisBucket
        .file(analysisStoragePath)
        .delete({ ignoreNotFound: true });
      deletedEditedAnalysisSource = true;
    } catch (deleteAnalysisSourceError) {
      console.error(
        "Error deleting generated analysis source file:",
        deleteAnalysisSourceError,
      );
    }
  }

  return {
    id,
    fileName: String(data.file_name || id),
    sourceBucketName,
    deletedOutputCount: deletedOutputPaths.length,
    deletedOutputPaths,
    deletedApprovalDoc,
    deletedFinalClientMappingDoc,
    deletedEditedAnalysisSource,
    originalDocument: { id, ...data },
  };
}

async function writeAuditEntry({
  action,
  collection,
  documentId,
  user,
  before,
  after,
}) {
  if (!user?.uid || !documentId) return;

  try {
    await getDb()
      .collection("audit_log")
      .add({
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
  const deletedWorkingCopy =
    await deleteAdminUploadWorkingCopy(documentSnapshot);
  const clearedDerivedData =
    await clearAdminUploadDerivedData(documentSnapshot);

  let deletedSourceObject = false;
  if (storagePath) {
    try {
      await sourceBucket.file(storagePath).delete({ ignoreNotFound: true });
      deletedSourceObject = true;
    } catch (deleteSourceError) {
      console.error(
        "Error deleting admin upload source object:",
        deleteSourceError,
      );
    }
  }

  await documentSnapshot.ref.delete();

  return {
    id,
    fileName: fallbackName,
    sourceBucketName: sourceBucket.name,
    deletedSourceObject,
    deletedSourcePath: storagePath || null,
    deletedOutputCount: clearedDerivedData.deletedOutputCount,
    deletedOutputPaths: clearedDerivedData.deletedOutputPaths,
    deletedApprovalDoc: clearedDerivedData.deletedApprovalDoc,
    deletedFinalClientMappingDoc:
      clearedDerivedData.deletedFinalClientMappingDoc,
    deletedWorkingCopy: deletedWorkingCopy.deleted,
    deletedWorkingCopyPath: deletedWorkingCopy.storagePath,
    originalDocument: { id, ...data },
  };
}

async function triggerLocalAiAlignmentJob({
  fileName,
  fileBuffer,
  customGeminiApiKey = "",
}) {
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
        ...(customGeminiApiKey
          ? {
              GEMINI_API_KEY_OVERRIDE: customGeminiApiKey,
            }
          : {}),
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
    const requestedSetId = String(req.query.set_id || "").trim();
    const includeAll = String(req.query.all || "").trim() === "1";
    const cacheKey = includeAll
      ? "__all__"
      : requestedSetId
        ? `set:${requestedSetId}`
        : "__active__";
    const cachedStandards = standardCache.get(cacheKey);
    if (cachedStandards) {
      return res.json(cachedStandards);
    }

    const activeSet = includeAll ? null : await getActiveCapteStandardsSet();
    let snapshot;

    if (requestedSetId) {
      snapshot = await getDb()
        .collection(CAPTE_STANDARDS_COLLECTION)
        .where("set_id", "==", requestedSetId)
        .get();
    } else if (activeSet?.id) {
      snapshot = await getDb()
        .collection(CAPTE_STANDARDS_COLLECTION)
        .where("set_id", "==", activeSet.id)
        .get();
    } else {
      snapshot = await getDb().collection(CAPTE_STANDARDS_COLLECTION).get();
    }

    const data = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
    standardCache.set(cacheKey, data);

    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/capte/sets", optionalAuth, async (req, res) => {
  try {
    const sets = await getCapteStandardsSetSummaries();
    res.json(sets);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post(
  "/capte/sets/:id/activate",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  auditLog("update", CAPTE_STANDARDS_SETS_COLLECTION),
  async (req, res) => {
    try {
      const setId = String(req.params.id || "").trim();
      if (!setId) {
        return res.status(400).json({
          error: "Validation error",
          message: "Standards set id is required.",
        });
      }

      const targetRef = getDb()
        .collection(CAPTE_STANDARDS_SETS_COLLECTION)
        .doc(setId);
      const targetSnapshot = await targetRef.get();
      if (!targetSnapshot.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "CAPTE standards set not found.",
        });
      }

      const activeSets = await getDb()
        .collection(CAPTE_STANDARDS_SETS_COLLECTION)
        .where("is_active", "==", true)
        .get();

      let batch = getDb().batch();
      let ops = 0;
      for (const activeDoc of activeSets.docs) {
        if (activeDoc.id === setId) continue;
        batch.set(
          activeDoc.ref,
          {
            is_active: false,
            deactivated_at: admin.firestore.FieldValue.serverTimestamp(),
            deactivated_by: req.user.email,
            updated_at: admin.firestore.FieldValue.serverTimestamp(),
            updated_by: req.user.email,
          },
          { merge: true },
        );
        ops += 1;
      }

      batch.set(
        targetRef,
        {
          is_active: true,
          activated_at: admin.firestore.FieldValue.serverTimestamp(),
          activated_by: req.user.email,
          updated_at: admin.firestore.FieldValue.serverTimestamp(),
          updated_by: req.user.email,
        },
        { merge: true },
      );
      ops += 1;

      if (ops > 0) {
        await batch.commit();
      }

      standardCache.clear();

      res.json({
        success: true,
        message: "CAPTE standards set activated successfully.",
        standards_set: {
          id: targetSnapshot.id,
          ...targetSnapshot.data(),
          is_active: true,
        },
      });
    } catch (err) {
      console.error("Error activating CAPTE standards set:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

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

      if (
        Number.isNaN(start) ||
        Number.isNaN(end) ||
        Number.isNaN(base) ||
        end < start
      ) {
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
  const clean = String(value || "")
    .replace(/\s+/g, "")
    .toUpperCase();
  if (!clean) return "";
  const keyLengths = unicodeMap
    ? Array.from(new Set(Array.from(unicodeMap.keys()).map((k) => k.length)))
        .filter((n) => n > 0)
        .sort((a, b) => b - a)
    : [4, 2];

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
  const controlChars = (sampleText.match(/[\x00-\x08\x0E-\x1F\x7F]/g) || [])
    .length;
  const punctuation = (sampleText.match(/[^\w\s]/g) || []).length;

  const score =
    lettersDigits / total -
    (punctuation / total) * 0.35 -
    (controlChars / total) * 1.5;
  return { score, total };
}

function extractTextFromPdfOperators(source, unicodeMap) {
  const output = [];
  const textBlocks = source.match(/BT[\s\S]*?ET/g) || [];

  for (const block of textBlocks) {
    const scalarMatches = block.match(/\((?:\\.|[^\\)])*\)\s*(?:Tj|')/g) || [];
    for (const match of scalarMatches) {
      const literal = match.match(/\(([\s\S]*)\)\s*(?:Tj|')/)?.[1] || "";
      output.push(decodePdfString(literal));
    }

    const hexScalarMatches =
      block.match(/<([0-9A-Fa-f\s]+)>\s*(?:Tj|')/g) || [];
    for (const match of hexScalarMatches) {
      const hex = match.match(/<([0-9A-Fa-f\s]+)>\s*(?:Tj|')/)?.[1] || "";
      output.push(
        decodePdfHexStringWithMap(hex, unicodeMap) || decodePdfHexString(hex),
      );
    }

    const arrayMatches = block.match(/\[(.*?)\]\s*(?:TJ|")/gs) || [];
    for (const match of arrayMatches) {
      const content = match.match(/\[(.*?)\]\s*(?:TJ|")/s)?.[1] || "";
      const parts =
        content.match(/\((?:\\.|[^\\)])*\)|<([0-9A-Fa-f\s]+)>/g) || [];
      for (const part of parts) {
        if (part.startsWith("(")) {
          output.push(decodePdfString(part.slice(1, -1)));
        } else if (part.startsWith("<")) {
          const hex = part.slice(1, -1);
          output.push(
            decodePdfHexStringWithMap(hex, unicodeMap) ||
              decodePdfHexString(hex),
          );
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
      const combinedText = normalizeObjectiveText(
        `${fullPreamble} ${listItems[i]}`,
      );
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

      const codeRaw =
        stdMatch?.groups?.code || looseStdMatch?.groups?.code || "";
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
  const flattened = String(pdfText || "")
    .replace(/\s+/g, " ")
    .trim();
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
    const objectiveText = normalizeObjectiveText(
      flattened.slice(textStart, textEnd),
    );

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

function parseCsvRows(csvText = "") {
  const normalized = String(csvText || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
  const rows = [];
  let current = [];
  let field = "";
  let insideQuotes = false;

  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index];
    const next = normalized[index + 1];

    if (char === '"') {
      if (insideQuotes && next === '"') {
        field += '"';
        index += 1;
      } else {
        insideQuotes = !insideQuotes;
      }
      continue;
    }

    if (char === "," && !insideQuotes) {
      current.push(field);
      field = "";
      continue;
    }

    if (char === "\n" && !insideQuotes) {
      current.push(field);
      rows.push(current);
      current = [];
      field = "";
      continue;
    }

    field += char;
  }

  if (field.length > 0 || current.length > 0) {
    current.push(field);
    rows.push(current);
  }

  return rows
    .map((row) => row.map((value) => String(value || "").trim()))
    .filter((row) => row.some((value) => value !== ""));
}

function parseCapteStandardsFromCsvText(csvText = "") {
  const rows = parseCsvRows(csvText);
  if (!rows.length) {
    const error = new Error("The CSV file is empty.");
    error.code = "empty-capte-csv";
    throw error;
  }

  const header = rows[0].map((value) => value.toLowerCase());
  const codeIndex = header.findIndex((value) =>
    ["code", "objective_code", "standard_code"].includes(value),
  );
  const textIndex = header.findIndex((value) =>
    ["description", "objective_text", "text", "standard_text"].includes(value),
  );

  if (codeIndex < 0 || textIndex < 0) {
    const error = new Error(
      'CAPTE CSV must include "Code" and "Description" columns.',
    );
    error.code = "invalid-capte-csv-header";
    throw error;
  }

  const byCode = new Map();
  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    const rawCode = String(row[codeIndex] || "").trim();
    const rawText = String(row[textIndex] || "").trim();
    if (!rawCode || !rawText) continue;

    const objectiveCode = rawCode
      .toUpperCase()
      .replace(/\s+/g, "")
      .replace(/\.+/g, ".");
    const objectiveText = rawText.replace(/\s+/g, " ").trim();
    if (!objectiveCode || !objectiveText) continue;

    byCode.set(objectiveCode, {
      objective_code: objectiveCode,
      objective_text: objectiveText,
    });
  }

  const standards = Array.from(byCode.values());
  if (!standards.length) {
    const error = new Error(
      "No CAPTE standards rows were found in the CSV file.",
    );
    error.code = "empty-capte-csv-body";
    throw error;
  }

  return standards;
}

async function getActiveCapteStandardsSet() {
  await ensureLegacyCapteStandardsSet();
  const snapshot = await getDb()
    .collection(CAPTE_STANDARDS_SETS_COLLECTION)
    .where("is_active", "==", true)
    .limit(1)
    .get();

  if (snapshot.empty) {
    return null;
  }

  const doc = snapshot.docs[0];
  return {
    id: doc.id,
    ...doc.data(),
  };
}

async function getCapteStandardsSetSummaries() {
  await ensureLegacyCapteStandardsSet();
  const snapshot = await getDb()
    .collection(CAPTE_STANDARDS_SETS_COLLECTION)
    .orderBy("created_at", "desc")
    .get();

  return snapshot.docs.map((doc) => ({
    id: doc.id,
    ...doc.data(),
  }));
}

async function ensureLegacyCapteStandardsSet() {
  const standardsSnapshot = await getDb()
    .collection(CAPTE_STANDARDS_COLLECTION)
    .get();
  const legacyDocs = standardsSnapshot.docs.filter(
    (doc) => !String(doc.data().set_id || "").trim(),
  );

  if (!legacyDocs.length) {
    return null;
  }

  const legacyRef = getDb()
    .collection(CAPTE_STANDARDS_SETS_COLLECTION)
    .doc(DEFAULT_LEGACY_CAPTE_SET_ID);
  const legacySnapshot = await legacyRef.get();
  const activeSnapshot = await getDb()
    .collection(CAPTE_STANDARDS_SETS_COLLECTION)
    .where("is_active", "==", true)
    .limit(1)
    .get();
  const shouldBeActive = activeSnapshot.empty;

  if (!legacySnapshot.exists) {
    await legacyRef.set(
      {
        set_name: DEFAULT_LEGACY_CAPTE_SET_NAME,
        set_year: DEFAULT_LEGACY_CAPTE_SET_YEAR,
        source_type: "legacy",
        source_file_name: null,
        standard_count: legacyDocs.length,
        is_active: shouldBeActive,
        created_at: admin.firestore.FieldValue.serverTimestamp(),
        created_by: "system",
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_by: "system",
        activated_at: shouldBeActive
          ? admin.firestore.FieldValue.serverTimestamp()
          : null,
        activated_by: shouldBeActive ? "system" : null,
        import_guidance:
          'Legacy 2024 CAPTE set migrated from the original single-set collection. CSV format for future sets should use "Code" and "Description" columns.',
      },
      { merge: true },
    );
  } else if (shouldBeActive && !legacySnapshot.data()?.is_active) {
    await legacyRef.set(
      {
        is_active: true,
        activated_at: admin.firestore.FieldValue.serverTimestamp(),
        activated_by: "system",
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_by: "system",
      },
      { merge: true },
    );
  }

  let batch = getDb().batch();
  let ops = 0;
  for (const legacyDoc of legacyDocs) {
    batch.set(
      legacyDoc.ref,
      {
        set_id: DEFAULT_LEGACY_CAPTE_SET_ID,
        set_name: DEFAULT_LEGACY_CAPTE_SET_NAME,
        set_year:
          normalizeCapteStandardsYear(
            legacyDoc.data().year,
            DEFAULT_LEGACY_CAPTE_SET_YEAR,
          ) || DEFAULT_LEGACY_CAPTE_SET_YEAR,
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_by: "system",
      },
      { merge: true },
    );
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

  return {
    id: DEFAULT_LEGACY_CAPTE_SET_ID,
    set_name: DEFAULT_LEGACY_CAPTE_SET_NAME,
    set_year: DEFAULT_LEGACY_CAPTE_SET_YEAR,
    is_active: shouldBeActive,
  };
}

async function importCapteStandardsSet({
  standards = [],
  setLabel = "",
  setYear = "",
  sourceType = "upload",
  sourceFileName = "",
  sourceStoragePath = "",
  actorEmail = "system",
  activateOnImport = true,
}) {
  const normalizedYear =
    normalizeCapteStandardsYear(setYear, DEFAULT_LEGACY_CAPTE_SET_YEAR) ||
    DEFAULT_LEGACY_CAPTE_SET_YEAR;
  const normalizedLabel = normalizeCapteStandardsLabel(
    setLabel,
    normalizedYear,
  );
  const setId = buildCapteStandardsSetId({
    label: normalizedLabel,
    year: normalizedYear,
  });
  const createdAt = admin.firestore.FieldValue.serverTimestamp();
  const setRef = getDb().collection(CAPTE_STANDARDS_SETS_COLLECTION).doc(setId);
  const normalizedStandards = Array.isArray(standards)
    ? standards
        .map((standard) => ({
          objective_code: String(standard?.objective_code || "")
            .toUpperCase()
            .replace(/\s+/g, "")
            .replace(/\.+/g, ".")
            .trim(),
          objective_text: String(standard?.objective_text || "")
            .replace(/\s+/g, " ")
            .trim(),
        }))
        .filter(
          (standard) => standard.objective_code && standard.objective_text,
        )
    : [];

  if (!normalizedStandards.length) {
    throw new Error("No CAPTE standards are available to import.");
  }

  if (activateOnImport) {
    const activeSets = await getDb()
      .collection(CAPTE_STANDARDS_SETS_COLLECTION)
      .where("is_active", "==", true)
      .get();

    if (!activeSets.empty) {
      let deactivateBatch = getDb().batch();
      let deactivateOps = 0;
      for (const activeDoc of activeSets.docs) {
        deactivateBatch.set(
          activeDoc.ref,
          {
            is_active: false,
            deactivated_at: admin.firestore.FieldValue.serverTimestamp(),
            deactivated_by: actorEmail,
            updated_at: admin.firestore.FieldValue.serverTimestamp(),
            updated_by: actorEmail,
          },
          { merge: true },
        );
        deactivateOps += 1;
        if (deactivateOps >= 400) {
          await deactivateBatch.commit();
          deactivateBatch = getDb().batch();
          deactivateOps = 0;
        }
      }
      if (deactivateOps > 0) {
        await deactivateBatch.commit();
      }
    }
  }

  await setRef.set(
    {
      set_name: normalizedLabel,
      set_year: normalizedYear,
      source_type: sourceType,
      source_file_name: sourceFileName || null,
      source_storage_path: sourceStoragePath || null,
      standard_count: normalizedStandards.length,
      is_active: Boolean(activateOnImport),
      import_guidance:
        'Prepare CSV files with "Code" and "Description" columns. Use CAPTE-style codes such as 7A.01, 7B1, 7B2.03, 7C1.03, or 7D10A. PDFs should preserve the code heading structure clearly.',
      created_at: createdAt,
      created_by: actorEmail,
      updated_at: createdAt,
      updated_by: actorEmail,
      activated_at: activateOnImport ? createdAt : null,
      activated_by: activateOnImport ? actorEmail : null,
    },
    { merge: true },
  );

  let batch = getDb().batch();
  let ops = 0;
  for (const standard of normalizedStandards) {
    const safeCode = sanitizeReportStem(
      String(standard.objective_code || "").replaceAll("/", "_"),
    );
    const standardRef = getDb()
      .collection(CAPTE_STANDARDS_COLLECTION)
      .doc(`${setId}__${safeCode}`);

    batch.set(
      standardRef,
      {
        ...standard,
        year: normalizedYear,
        set_id: setId,
        set_name: normalizedLabel,
        set_year: normalizedYear,
        imported_at: admin.firestore.FieldValue.serverTimestamp(),
        imported_by: actorEmail,
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_by: actorEmail,
      },
      { merge: true },
    );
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

  standardCache.clear();

  return {
    id: setId,
    set_name: normalizedLabel,
    set_year: normalizedYear,
    standard_count: normalizedStandards.length,
    is_active: Boolean(activateOnImport),
  };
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

app.get(
  ["/client_mappings_syllabus", "/client_mappings_syllaby"],
  optionalAuth,
  async (req, res) => {
    try {
      const snapshot = await getDb()
        .collection(CLIENT_MAPPINGS_SYLLABUS_COLLECTION)
        .get();
      const data = snapshot.docs.map((doc) => {
        const raw = doc.data() || {};
        const identity = getStoredSyllabusCourseIdentity({
          source_course: raw.source_course,
          file_name: raw.file_name,
          course_id: raw.course_id || raw.CourseID,
          section_id: raw.section_id || raw.SectionID,
          course_name: raw.course_name || raw.CourseName,
        });
        const semester = normalizeSyllabusSemester(
          raw.semester || raw.Timeline,
          deriveSyllabusSemesterFromText(
            raw.source_course,
            raw.file_name,
            raw.upload_storage_path,
            identity.CourseName,
            identity.CourseID,
          ),
        );

        return {
          id: doc.id,
          ...raw,
          CourseID: identity.CourseID,
          SectionID: identity.SectionID,
          CourseName: identity.CourseName,
          Year: normalizeProgramYear(raw.Year ?? raw.year, null),
          year: normalizeProgramYear(raw.Year ?? raw.year, null),
          Timeline: semester,
          semester,
        };
      });
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  },
);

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
      const {
        CourseID,
        CourseName,
        Timeline,
        Year,
        CatalogYear,
        Objectives = [],
      } = req.body;
      const normalizedCourseId = normalizeSyllabusCourseId(CourseID, null);
      const normalizedCourseName = normalizeSyllabusCourseName(
        CourseName,
        null,
      );
      const normalizedYear = normalizeProgramYear(Year, null);
      const normalizedCatalogYear = String(CatalogYear ?? "").trim();

      if (
        !normalizedCourseId ||
        !normalizedCourseName ||
        !normalizedYear ||
        !normalizedCatalogYear
      ) {
        return res.status(400).json({
          error: "Validation error",
          message:
            "CourseID, CourseName, Catalog Year, and Year (1, 2, or 3) are required",
        });
      }

      const existingCourse =
        await findRegisteredCourseRecordByCourseId(normalizedCourseId);

      if (existingCourse) {
        return res.status(409).json({
          error: "Duplicate course",
          message: `A course with code ${normalizedCourseId} is already registered.`,
        });
      }

      const courseData = {
        CourseID: normalizedCourseId,
        CourseName: normalizedCourseName,
        Timeline: normalizeSyllabusSemester(Timeline, Timeline || null),
        Year: normalizedYear,
        CatalogYear: normalizedCatalogYear,
        Objectives: Array.isArray(Objectives) ? Objectives : [],
        created_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
        created_by: req.user.email,
      };

      const docRef = await getDb()
        .collection("Courses_Objectives")
        .add(courseData);

      console.log(
        `✅ Course created by ${req.user.email}: ${CourseID} - ${CourseName}`,
      );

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
      const { CourseID, CourseName, Timeline, Year, CatalogYear, Objectives } =
        req.body;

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

      if (CourseID !== undefined) {
        const normalizedCourseId = normalizeSyllabusCourseId(
          CourseID,
          doc.data()?.CourseID || null,
        );
        const existingCourse = normalizedCourseId
          ? await findRegisteredCourseRecordByCourseId(normalizedCourseId)
          : null;

        if (existingCourse && existingCourse.id !== id) {
          return res.status(409).json({
            error: "Duplicate course",
            message: `A course with code ${normalizedCourseId} is already registered.`,
          });
        }

        updateData.CourseID = normalizedCourseId;
      }
      if (CourseName !== undefined)
        updateData.CourseName = normalizeSyllabusCourseName(
          CourseName,
          doc.data()?.CourseName || null,
        );
      if (Timeline !== undefined)
        updateData.Timeline = normalizeSyllabusSemester(
          Timeline,
          Timeline || null,
        );
      if (Year !== undefined) {
        const normalizedYear = normalizeProgramYear(Year, null);
        if (!normalizedYear) {
          return res.status(400).json({
            error: "Validation error",
            message: "Year must be 1, 2, or 3",
          });
        }
        updateData.Year = normalizedYear;
      }
      if (CatalogYear !== undefined) {
        const normalizedCatalogYear = String(CatalogYear ?? "").trim();
        if (!normalizedCatalogYear) {
          return res.status(400).json({
            error: "Validation error",
            message: "Catalog Year is required",
          });
        }
        updateData.CatalogYear = normalizedCatalogYear;
      }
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
      const courseCode = String(courseData?.CourseID || "").trim();
      const deletedMappings = await deleteClientMappingsForCourse(id, courseCode);
      await docRef.delete();

      console.log(
        `✅ Course deleted by ${req.user.email}: ${id} (${courseData.CourseID}), removed ${deletedMappings.deleted} related client mapping(s)`,
      );

      res.json({
        success: true,
        message: `Course "${courseData.CourseID} - ${courseData.CourseName}" deleted successfully`,
        deleted_client_mappings: deletedMappings.deleted,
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

function normalizeEmbeddedObjectives(rawObjectives) {
  const normalized = Array.isArray(rawObjectives)
    ? rawObjectives
    : rawObjectives && typeof rawObjectives === "object"
      ? Object.values(rawObjectives)
      : [];

  return normalized
    .map((objective) => ({
      Description: String(objective?.Description || "").trim(),
      CAPTEStandards: Array.isArray(objective?.CAPTEStandards)
        ? objective.CAPTEStandards.filter(
            (code) => typeof code === "string" && code.trim(),
          )
        : [],
    }))
    .filter((objective) => objective.Description);
}

/**
 * Sync Objectives from Courses_Objectives → Client_Mappings.
 * Preserves existing CAPTEStandards on unchanged objectives and can optionally
 * rerun AI remapping for edited/new objectives.
 */
async function syncObjectivesToClientMappings(
  courseId,
  newObjectives,
  userEmail,
  options = {},
) {
  try {
    const courseDoc = await getDb()
      .collection("Courses_Objectives")
      .doc(courseId)
      .get();
    if (!courseDoc.exists) return;
    const courseData = courseDoc.data() || {};
    const courseCode = courseData.CourseID;
    if (!courseCode) return;

    const nextObjectives = normalizeEmbeddedObjectives(newObjectives);
    const cmSnap = await getDb()
      .collection("Client_Mappings")
      .where("CourseID", "==", courseCode)
      .limit(1)
      .get();

    const cmDoc = cmSnap.empty ? null : cmSnap.docs[0];
    const existing = normalizeEmbeddedObjectives(cmDoc?.data()?.Objectives);

    // Lookup existing CAPTEStandards by Description
    const byDesc = new Map();
    for (const obj of existing) {
      if (obj.Description)
        byDesc.set(obj.Description, obj.CAPTEStandards || []);
    }

    const remapIndexes = new Set(
      Array.isArray(options.remapIndexes)
        ? options.remapIndexes
            .map((value) => Number.parseInt(String(value), 10))
            .filter((value) => Number.isInteger(value) && value >= 0)
        : [],
    );
    const shouldRemapAll = options.remapAll === true;
    const shouldRemapAny = shouldRemapAll || remapIndexes.size > 0;
    const standards = shouldRemapAny ? await getCapteStandardsForMapping() : [];
    const remapModel = String(options.remapModel || "").trim();
    const preserveExistingMappingsOnFailure =
      options.preserveExistingMappingsOnFailure !== false;
    const retryRateLimits = options.retryRateLimits !== false;
    const rateLimitRetryDelaysMs = Array.isArray(options.rateLimitRetryDelaysMs)
      ? options.rateLimitRetryDelaysMs
          .map((value) => Number.parseInt(String(value), 10))
          .filter((value) => Number.isInteger(value) && value > 0)
      : [6000, 12000];
    const stopAfterRateLimitFailure =
      options.stopAfterRateLimitFailure === true;

    let remappedCount = 0;
    let remapFailedCount = 0;
    let rateLimitFailures = 0;
    let stoppedDueToRateLimit = false;
    const failedObjectives = [];

    // Merge: preserve CAPTEStandards on unchanged objectives and rerun AI when requested.
    const merged = [];
    for (let index = 0; index < nextObjectives.length; index += 1) {
      const obj = nextObjectives[index];
      const preservedCodes =
        byDesc.get(obj.Description) || obj.CAPTEStandards || [];
      let mappedCodes = preservedCodes;
      const shouldRemapThisObjective =
        shouldRemapAll || remapIndexes.has(index);
      let stopAfterThisObjective = false;

      if (shouldRemapThisObjective && obj.Description) {
        if (standards.length > 0) {
          try {
            let aiResult = null;
            let rateLimitRetryIndex = -1;

            while (true) {
              try {
                aiResult = await runGeminiMapping(obj.Description, standards, {
                  customGeminiApiKey: String(
                    options.customGeminiApiKey || "",
                  ).trim(),
                  model: remapModel,
                });
                break;
              } catch (err) {
                if (!retryRateLimits || !isGeminiRateLimitError(err)) {
                  throw err;
                }

                if (rateLimitRetryIndex >= rateLimitRetryDelaysMs.length - 1) {
                  throw err;
                }

                rateLimitRetryIndex += 1;
                const waitMs = rateLimitRetryDelaysMs[rateLimitRetryIndex];
                console.warn(
                  `⚠️ Rate limited while remapping ${courseCode} objective ${index + 1}; retrying in ${waitMs}ms`,
                );
                await sleep(waitMs);
              }
            }

            const standard = resolveMappedStandard(aiResult, standards);
            mappedCodes =
              standard?.objective_code || aiResult.standard_code
                ? [standard?.objective_code || aiResult.standard_code].filter(
                    Boolean,
                  )
                : [];
            remappedCount += 1;
          } catch (err) {
            remapFailedCount += 1;
            const wasRateLimited = isGeminiRateLimitError(err);
            if (wasRateLimited) {
              rateLimitFailures += 1;
              if (stopAfterRateLimitFailure) {
                stoppedDueToRateLimit = true;
                stopAfterThisObjective = true;
              }
            }
            mappedCodes = preserveExistingMappingsOnFailure
              ? preservedCodes
              : [];
            failedObjectives.push({
              objective_number: index + 1,
              objective_text: obj.Description,
              message: String(err?.message || err || "Objective remap failed"),
              rate_limited: wasRateLimited,
              preserved_existing_on_failure: preserveExistingMappingsOnFailure,
            });
            console.warn(
              `⚠️ Objective remap failed for ${courseCode} objective ${index + 1}:`,
              err.message,
            );
          }
        } else {
          mappedCodes = [];
        }
      }

      merged.push({
        Description: obj.Description,
        CAPTEStandards: Array.from(
          new Set(
            (Array.isArray(mappedCodes) ? mappedCodes : [])
              .map((code) => String(code || "").trim())
              .filter(Boolean),
          ),
        ),
      });

      if (stopAfterThisObjective) {
        for (
          let remainingIndex = index + 1;
          remainingIndex < nextObjectives.length;
          remainingIndex += 1
        ) {
          const remainingObjective = nextObjectives[remainingIndex];
          const remainingPreservedCodes =
            byDesc.get(remainingObjective.Description) ||
            remainingObjective.CAPTEStandards ||
            [];

          merged.push({
            Description: remainingObjective.Description,
            CAPTEStandards: Array.from(
              new Set(
                (Array.isArray(remainingPreservedCodes)
                  ? remainingPreservedCodes
                  : []
                )
                  .map((code) => String(code || "").trim())
                  .filter(Boolean),
              ),
            ),
          });
        }
        break;
      }
    }

    const payload = {
      CourseID: courseCode,
      CourseName: courseData.CourseName || null,
      Year: normalizeProgramYear(courseData.Year, null),
      Objectives: merged,
      updated_at: admin.firestore.FieldValue.serverTimestamp(),
      updated_by: userEmail,
    };

    if (cmDoc) {
      await cmDoc.ref.update(payload);
    } else {
      await getDb()
        .collection("Client_Mappings")
        .doc(courseId)
        .set({
          ...payload,
          created_at: admin.firestore.FieldValue.serverTimestamp(),
          created_by: userEmail,
        });
    }

    console.log(
      `✅ Synced ${merged.length} objectives to Client_Mappings for ${courseCode} (${remappedCount} remapped, ${remapFailedCount} failed)`,
    );

    return {
      objective_count: merged.length,
      remapped: remappedCount,
      remap_failed: remapFailedCount,
      failed_objectives: failedObjectives,
      rate_limit_failures: rateLimitFailures,
      stopped_due_to_rate_limit: stoppedDueToRateLimit,
      preserved_existing_on_failure: preserveExistingMappingsOnFailure,
      created_mapping: !cmDoc,
    };
  } catch (err) {
    console.warn(
      `⚠️ Client_Mappings sync failed for ${courseId}:`,
      err.message,
    );
    return {
      objective_count: 0,
      remapped: 0,
      remap_failed: 0,
      failed_objectives: [],
      rate_limit_failures: 0,
      stopped_due_to_rate_limit: false,
      preserved_existing_on_failure: false,
      created_mapping: false,
      error: err.message,
    };
  }
}

async function deleteClientMappingsForCourse(courseDocId, courseCode) {
  const db = getDb();
  const refsToDelete = new Map();

  if (courseDocId) {
    refsToDelete.set(
      courseDocId,
      db.collection("Client_Mappings").doc(courseDocId),
    );
  }

  if (courseCode) {
    const snapshot = await db
      .collection("Client_Mappings")
      .where("CourseID", "==", courseCode)
      .get();

    for (const doc of snapshot.docs) {
      refsToDelete.set(doc.id, doc.ref);
    }
  }

  if (!refsToDelete.size) {
    return { deleted: 0 };
  }

  const batch = db.batch();
  for (const ref of refsToDelete.values()) {
    batch.delete(ref);
  }
  await batch.commit();

  return { deleted: refsToDelete.size };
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
      const customGeminiApiKey = getCustomGeminiApiKeyFromRequest(req);

      if (!Description) {
        return res.status(400).json({
          error: "Validation error",
          message: "Description is required",
        });
      }

      if (!course_id) {
        return res.status(400).json({
          error: "Validation error",
          message:
            "course_id is required — objectives are embedded in course documents",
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
      const currentObjectives = normalizeEmbeddedObjectives(
        courseData.Objectives,
      );

      const newObjective = { Description };
      currentObjectives.push(newObjective);

      await courseRef.update({
        Objectives: currentObjectives,
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_by: req.user.email,
      });

      // Sync to Client_Mappings
      const syncSummary = await syncObjectivesToClientMappings(
        course_id,
        currentObjectives,
        req.user.email,
        {
          remapIndexes: [currentObjectives.length - 1],
          customGeminiApiKey,
        },
      );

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
        sync_summary: syncSummary,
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
      const customGeminiApiKey = getCustomGeminiApiKeyFromRequest(req);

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
      const objectives = normalizeEmbeddedObjectives(courseData.Objectives);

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
      const syncSummary = await syncObjectivesToClientMappings(
        courseId,
        objectives,
        req.user.email,
        {
          remapIndexes: [idx],
          customGeminiApiKey,
        },
      );

      // Clear cache
      objectiveCache.clear();

      console.log(
        `✅ Objective ${idx} updated in course ${courseId} by ${req.user.email}`,
      );

      res.json({
        success: true,
        message: "Objective updated successfully",
        objective: objectives[idx],
        sync_summary: syncSummary,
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
      const objectives = normalizeEmbeddedObjectives(courseData.Objectives);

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
      const syncSummary = await syncObjectivesToClientMappings(
        courseId,
        objectives,
        req.user.email,
      );

      // Clear cache
      objectiveCache.clear();

      console.log(
        `✅ Objective ${idx} removed from course ${courseId} by ${req.user.email}: "${(removed.Description || "").substring(0, 50)}"`,
      );

      res.json({
        success: true,
        message: "Objective removed from course successfully",
        sync_summary: syncSummary,
      });
    } catch (err) {
      console.error("Error deleting objective:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

/**
 * Rerun AI remapping for every objective in a single course.
 * @route POST /courses/:courseId/rerun-analysis
 * @access Private - requires admin role
 */
app.post(
  "/courses/:courseId/rerun-analysis",
  verifyToken,
  requireRole("admin"),
  auditLog("update", "Client_Mappings"),
  async (req, res) => {
    try {
      const { courseId } = req.params;
      const customGeminiApiKey = getCustomGeminiApiKeyFromRequest(req);

      if (!courseId) {
        return res.status(400).json({
          error: "Validation error",
          message: "courseId is required",
        });
      }

      const standards = await getCapteStandardsForMapping();
      if (!standards.length) {
        return res.status(409).json({
          error: "Missing CAPTE standards",
          message:
            "No CAPTE standards are available for course-objective analysis right now.",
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

      const courseData = courseDoc.data() || {};
      const objectives = normalizeEmbeddedObjectives(courseData.Objectives);

      const syncSummary = await syncObjectivesToClientMappings(
        courseId,
        objectives,
        req.user.email,
        {
          remapAll: true,
          customGeminiApiKey,
          remapModel: COURSE_OBJECTIVE_BULK_RERUN_MODEL,
          retryRateLimits: true,
          rateLimitRetryDelaysMs: [6000, 12000],
          stopAfterRateLimitFailure: true,
          preserveExistingMappingsOnFailure: true,
        },
      );

      objectiveCache.clear();

      console.log(
        `✅ Reran objective analysis for ${courseData.CourseID || courseId} by ${req.user.email}`,
      );

      res.json({
        success: true,
        message: "Course objective analysis reran successfully",
        course_id: courseData.CourseID || courseId,
        summary: {
          objectives_processed: objectives.length,
          remapped: syncSummary.remapped || 0,
          remap_failed: syncSummary.remap_failed || 0,
          model_used: COURSE_OBJECTIVE_BULK_RERUN_MODEL,
          rate_limit_failures: syncSummary.rate_limit_failures || 0,
          stopped_due_to_rate_limit:
            syncSummary.stopped_due_to_rate_limit || false,
          preserved_existing_on_failure:
            syncSummary.preserved_existing_on_failure !== false,
          created_mapping: syncSummary.created_mapping || false,
        },
      });
    } catch (err) {
      console.error("Error rerunning course objective analysis:", err);
      res.status(500).json({
        error: err.message,
        message: "Unable to rerun course objective analysis right now.",
      });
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
      const customGeminiApiKey = getCustomGeminiApiKeyFromRequest(req);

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
          rawCourse?.CourseName ??
            rawCourse?.courseName ??
            rawCourse?.name ??
            "",
        ).trim();
        const timeline = String(
          rawCourse?.Timeline ?? rawCourse?.semester ?? "",
        ).trim();
        const yearRaw = rawCourse?.Year ?? rawCourse?.year ?? "";
        const year = normalizeProgramYear(yearRaw, null);

        if (!year) {
          return res.status(400).json({
            error: "Validation error",
            message: `Year must be 1, 2, or 3 at course index ${index}: ${yearRaw}`,
          });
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
        const objectiveList = Array.isArray(rawObjectives)
          ? rawObjectives
          : rawObjectives && typeof rawObjectives === "object"
            ? Object.values(rawObjectives)
            : [];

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

      const duplicateCourseIds = [];
      for (const course of normalizedCourses) {
        const existing = await getDb()
          .collection("Courses_Objectives")
          .doc(course.CourseID)
          .get();
        if (existing.exists) {
          duplicateCourseIds.push(course.CourseID);
        }
      }

      if (duplicateCourseIds.length > 0) {
        const uniqueDuplicates = Array.from(new Set(duplicateCourseIds));
        return res.status(409).json({
          error: "Duplicate course codes",
          message:
            `These course codes already exist and were not imported: ${uniqueDuplicates.join(", ")}. ` +
            "Use new course codes or edit the existing courses in Course Objectives Review.",
          duplicate_course_ids: uniqueDuplicates,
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

        const nowData = {
          ...course,
          imported_at: admin.firestore.FieldValue.serverTimestamp(),
          imported_by: req.user.email,
          updated_at: admin.firestore.FieldValue.serverTimestamp(),
          updated_by: req.user.email,
        };

        batch.set(docRef, {
          ...nowData,
          created_at: admin.firestore.FieldValue.serverTimestamp(),
          created_by: req.user.email,
        });
        createdCount += 1;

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
        { customGeminiApiKey },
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
 * Import a CAPTE standards CSV as a named standards set.
 * @route POST /capte/import-csv
 * @access Private - requires admin role
 * @body { csvBase64: string, fileName: string, setName?: string, setYear?: string, activateOnImport?: boolean }
 */
app.post(
  "/capte/import-csv",
  verifyToken,
  requireRole("admin"),
  auditLog("create", CAPTE_STANDARDS_SETS_COLLECTION),
  async (req, res) => {
    try {
      const {
        csvBase64,
        fileName,
        setName,
        setYear,
        activateOnImport = true,
      } = req.body || {};

      const inferredName = String(fileName || "capte-standards.csv");
      if (!inferredName.toLowerCase().endsWith(".csv")) {
        return res.status(400).json({
          error: "Validation error",
          message: "fileName must end with .csv",
        });
      }

      const sanitizedBase64 = String(csvBase64 || "")
        .replace(/^data:text\/csv;base64,/, "")
        .trim();
      if (!sanitizedBase64) {
        return res.status(400).json({
          error: "Validation error",
          message: "csvBase64 is required.",
        });
      }

      const csvText = Buffer.from(sanitizedBase64, "base64").toString("utf8");
      const standards = parseCapteStandardsFromCsvText(csvText);
      const importedSet = await importCapteStandardsSet({
        standards,
        setLabel: setName || inferredName.replace(/\.[^.]+$/, ""),
        setYear,
        sourceType: "csv",
        sourceFileName: inferredName,
        actorEmail: req.user.email,
        activateOnImport: Boolean(activateOnImport),
      });

      return res.json({
        success: true,
        message: "CAPTE CSV imported successfully.",
        summary: importedSet,
      });
    } catch (err) {
      console.error("Error importing CAPTE CSV:", err);
      return res.status(500).json({
        error: "Import failed",
        message: err.message,
      });
    }
  },
);

/**
 * Convert an uploaded CAPTE PDF to JSON and import it as a named standards set.
 * @route POST /capte/import-pdf
 * @access Private - requires admin role
 * @body { storagePath: string, bucket?: string, setName?: string, setYear?: string, activateOnImport?: boolean }
 */
app.post(
  "/capte/import-pdf",
  verifyToken,
  requireRole("admin"),
  auditLog("create", CAPTE_STANDARDS_SETS_COLLECTION),
  async (req, res) => {
    const {
      storagePath,
      fileName,
      pdfBase64,
      bucket,
      setName,
      setYear,
      activateOnImport = true,
    } = req.body || {};

    const hasStoragePath =
      typeof storagePath === "string" && storagePath.trim() !== "";
    const hasInlinePdf =
      typeof pdfBase64 === "string" && pdfBase64.trim() !== "";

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
        const activeBucket = bucket ? storage.bucket(bucket) : storage.bucket();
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
        console.warn(
          "pdf-parse failed, using low-level fallback:",
          pdfParseErr?.message,
        );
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
            standards.length === 0
              ? "The PDF was processed but no CAPTE standards were extracted."
              : "Extracted CAPTE text appears unreadable. Likely a font-encoding/CID mapping issue.",
          diagnostics: {
            extracted_text_length: String(extractedText || "").length,
            extracted_text_preview: normalizedPreview,
            parsed_rows: standards.length,
            readability_score: Number(readability.score.toFixed(3)),
          },
        });
      }

      const importedSet = await importCapteStandardsSet({
        standards,
        setLabel:
          setName ||
          String(fileName || "uploaded-capte.pdf").replace(/\.[^.]+$/, ""),
        setYear,
        sourceType: "pdf",
        sourceFileName: String(fileName || "uploaded-capte.pdf"),
        sourceStoragePath: hasStoragePath ? storagePath : "",
        actorEmail: req.user.email,
        activateOnImport: Boolean(activateOnImport),
      });

      return res.json({
        success: true,
        message: "CAPTE PDF parsed and imported successfully",
        summary: {
          source: hasStoragePath
            ? storagePath
            : String(fileName || "uploaded-capte.pdf"),
          imported_count: standards.length,
          standards_set: importedSet,
          target_collection: CAPTE_STANDARDS_COLLECTION,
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
      const activeSet = await getActiveCapteStandardsSet();

      if (!objective_code || !objective_text) {
        return res.status(400).json({
          error: "Validation error",
          message: "Objective code and objective text are required",
        });
      }

      const standardData = {
        objective_code,
        objective_text,
        year: year || activeSet?.set_year || null,
        set_id: activeSet?.id || null,
        set_name: activeSet?.set_name || null,
        set_year: activeSet?.set_year || year || null,
        imported_at: admin.firestore.FieldValue.serverTimestamp(),
        created_by: req.user.email,
      };

      const docRef = await getDb()
        .collection(CAPTE_STANDARDS_COLLECTION)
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
  return trimmed
    .replace(/^```[\w-]*\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

function normalizeConfidence(value) {
  const parsed = Number.parseFloat(String(value));
  if (Number.isNaN(parsed)) return 0;
  return Math.max(0, Math.min(1, parsed));
}

async function getCapteStandardsForMapping() {
  const activeSet = await getActiveCapteStandardsSet();
  const snapshot = activeSet?.id
    ? await getDb()
        .collection(CAPTE_STANDARDS_COLLECTION)
        .where("set_id", "==", activeSet.id)
        .get()
    : await getDb().collection(CAPTE_STANDARDS_COLLECTION).get();

  return snapshot.docs.map((doc) => ({
    id: doc.id,
    objective_code: String(doc.data().objective_code || "").trim(),
    objective_text: String(doc.data().objective_text || "").trim(),
    set_id: String(doc.data().set_id || "").trim() || null,
    set_name: String(doc.data().set_name || "").trim() || null,
    set_year:
      String(doc.data().set_year || doc.data().year || "").trim() || null,
  }));
}

function buildGeminiMappingPrompt(objectiveText, standards, options = {}) {
  const standardsContext = standards
    .map(
      (s) =>
        `- id: ${s.id}\n  code: ${s.objective_code}\n  text: ${s.objective_text}`,
    )
    .join("\n");
  const retrySuffix = options.retryInvalidJson
    ? "\n\nYour previous response was not valid JSON. Return ONLY strict JSON with double-quoted keys and values, no markdown fences, no commentary, and no trailing commas."
    : "";

  return `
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
${objectiveText}${retrySuffix}
`;
}

async function runGeminiMapping(objectiveText, standards, options = {}) {
  const customGeminiApiKey = String(options.customGeminiApiKey || "").trim();
  const apiKey = customGeminiApiKey || process.env.GEMINI;
  const provider = resolveGeminiProvider(options);
  const modelName = String(options.model || "").trim() || "gemini-2.5-flash";
  const maxInvalidJsonRetries = Number.isInteger(options.maxInvalidJsonRetries)
    ? Math.max(0, options.maxInvalidJsonRetries)
    : 1;
  const maxTemporaryUnavailableRetries = Number.isInteger(
    options.maxTemporaryUnavailableRetries,
  )
    ? Math.max(0, options.maxTemporaryUnavailableRetries)
    : 1;
  const temporaryUnavailableRetryDelayMs =
    Number.isInteger(options.temporaryUnavailableRetryDelayMs) &&
    options.temporaryUnavailableRetryDelayMs > 0
      ? options.temporaryUnavailableRetryDelayMs
      : 2500;
  if (provider === "ai_studio" && !apiKey) {
    throw new Error("GEMINI secret is not configured");
  }
  if (!Array.isArray(standards) || standards.length === 0) {
    throw new Error("No CAPTE standards available for AI mapping");
  }

  const model =
    provider === "ai_studio"
      ? new GoogleGenerativeAI(apiKey).getGenerativeModel({
          model: modelName,
          generationConfig: {
            responseMimeType: "application/json",
          },
        })
      : null;

  let parsed = null;
  let lastResponseText = "";

  for (let attempt = 0; attempt <= maxInvalidJsonRetries; attempt += 1) {
    const prompt = buildGeminiMappingPrompt(objectiveText, standards, {
      retryInvalidJson: attempt > 0,
    });
    let result = null;

    for (
      let serviceAttempt = 0;
      serviceAttempt <= maxTemporaryUnavailableRetries;
      serviceAttempt += 1
    ) {
      try {
        if (provider === "vertex") {
          lastResponseText = await generateVertexGeminiContent(
            prompt,
            modelName,
          );
          result = { response: { text: () => lastResponseText } };
        } else {
          result = await model.generateContent(prompt);
        }
        break;
      } catch (err) {
        if (
          !isGeminiTemporaryUnavailableError(err) ||
          serviceAttempt >= maxTemporaryUnavailableRetries
        ) {
          throw err;
        }

        const waitMs =
          temporaryUnavailableRetryDelayMs * Math.max(1, serviceAttempt + 1);
        console.warn(
          `⚠️ Gemini service temporarily unavailable for objective remap; retrying in ${waitMs}ms (attempt ${serviceAttempt + 2}/${maxTemporaryUnavailableRetries + 1})`,
        );
        await sleep(waitMs);
      }
    }

    lastResponseText = result?.response?.text?.() || "";
    const jsonText = sanitizeJsonResponse(lastResponseText);

    try {
      parsed = JSON.parse(jsonText);
      break;
    } catch (err) {
      if (attempt < maxInvalidJsonRetries) {
        console.warn(
          `⚠️ Gemini returned invalid JSON for objective remap; retrying once with stricter JSON instructions (attempt ${attempt + 2}/${maxInvalidJsonRetries + 1})`,
        );
        continue;
      }

      console.error("Gemini raw output:", lastResponseText);
      throw new Error("Gemini returned invalid JSON");
    }
  }

  return {
    standard_id: String(parsed.standard_id || "").trim(),
    standard_code: String(parsed.standard_code || "").trim(),
    confidence: normalizeConfidence(parsed.confidence),
    rationale: String(parsed.rationale || "").trim(),
    model: modelName,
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
  const digest = createHash("sha256")
    .update(signature)
    .digest("hex")
    .slice(0, 24);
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

async function generateAiMappingsForCourses(courses, actorEmail, options = {}) {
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
        const aiResult = await runGeminiMapping(objectiveText, standards, {
          customGeminiApiKey: String(options.customGeminiApiKey || "").trim(),
        });
        const standard = resolveMappedStandard(aiResult, standards);

        await upsertAiMapping(
          {
            ...course,
            objective_number: Number.parseInt(String(objectiveNumber), 10) || 0,
            objective_text: objectiveText,
            standard_id: standard?.id || null,
            standard_code:
              standard?.objective_code || aiResult.standard_code || null,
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

      const numericObjectiveNumber = Number.parseInt(
        String(objective_number),
        10,
      );

      const data = {
        CourseID: String(course_id || "").trim(),
        CourseName: String(course_name || "").trim(),
        Timeline: String(timeline || "").trim(),
        Year: year ?? null,
        objective_number: Number.isNaN(numericObjectiveNumber)
          ? 0
          : numericObjectiveNumber,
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

      if (course_id !== undefined)
        updateData.course_id = String(course_id).trim();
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
      if (standard_id !== undefined)
        updateData.standard_id = standard_id || null;
      if (standard_code !== undefined)
        updateData.standard_code = standard_code || null;
      if (standard_text !== undefined)
        updateData.standard_text = standard_text || null;
      if (confidence !== undefined)
        updateData.confidence = normalizeConfidence(confidence);
      if (rationale !== undefined)
        updateData.rationale = String(rationale || "");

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
app.post(
  "/cache/clear",
  verifyToken,
  requireRole("admin"),
  async (req, res) => {
    objectiveCache.clear();
    standardCache.clear();
    res.json({ ok: true, message: "All caches cleared" });
  },
);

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
app.get(
  "/admin/ai-mappings",
  verifyToken,
  requireRole("admin"),
  async (req, res) => {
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
        uploadDocs.find((doc) => doc.data()?.bucket_name)?.data()
          ?.bucket_name || "";
      const outputBucketName = getAiOutputBucketName(uploadBucketName);
      const outputPrefix = normalizePrefix(AI_ALIGNMENT_OUTPUT_PREFIX);

      let outputWarning = null;
      let outputCandidatesByStem = new Map();
      const targetReportStems = uploadDocs.flatMap((doc) =>
        collectAdminUploadReportStems(doc.data() || {}, doc.id),
      );

      if (outputBucketName) {
        try {
          outputCandidatesByStem = await getAiOutputCandidatesByStem(
            admin.storage().bucket(outputBucketName),
            outputPrefix,
            targetReportStems,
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
          const baseName = path.posix.basename(
            storagePath || fallbackName || doc.id,
          );
          const reportStem =
            collectAdminUploadReportStems(data, doc.id)[0] ||
            sanitizeReportStem(path.posix.parse(baseName).name);
          const outputCandidates = outputCandidatesByStem.get(reportStem) || [];

          let report = null;
          let reportError = null;
          let outputError = null;
          let approval = null;
          let approvalError = null;
          let selectedOutputInfo = null;
          let reconciledAnalysisStatus = data.analysis_status || "unknown";
          let reconciledAnalysisError = data.analysis_error || null;
          let reconciledAnalysisUpdatedAt = toIsoString(
            data.analysis_updated_at,
          );
          let reconciledOutputPath =
            String(data.analysis_storage_path || "").trim() || null;
          let reconciledOutputFileName =
            String(data.analysis_file_name || "").trim() || null;
          let reconciledOperationName = data.analysis_operation_name || null;

          if (outputCandidates.length > 0) {
            const resolvedOutput =
              await selectPreferredAiOutput(outputCandidates);
            selectedOutputInfo = resolvedOutput.outputInfo || null;
            report = resolvedOutput.report || null;
            reportError = resolvedOutput.reportError || null;
            outputError = resolvedOutput.outputError || null;
          }

          try {
            const approvalSnapshot = await getDb()
              .collection(SYLLABUS_APPROVAL_COLLECTION)
              .doc(doc.id)
              .get();
            approval = serializeSyllabusApprovalSnapshot(approvalSnapshot);
          } catch (existingApprovalError) {
            approvalError =
              existingApprovalError?.message ||
              "Unable to load syllabus approval state from Firestore.";
          }

          if (report || outputError || reportError) {
            try {
              const reconciliation = await reconcileAdminUploadAnalysisState({
                documentSnapshot: doc,
                report,
                failureMessage: outputError || reportError || null,
                outputInfo: selectedOutputInfo,
                actorEmail: req.user?.email || "system",
              });
              approval = reconciliation.approval || approval;
              reconciledAnalysisStatus = reconciliation.analysisStatus;
              reconciledAnalysisError = reconciliation.analysisError;
              reconciledAnalysisUpdatedAt = reconciliation.analysisUpdatedAt;
              reconciledOutputPath = reconciliation.outputPath;
              reconciledOutputFileName = reconciliation.outputFileName;
              reconciledOperationName = null;
              approvalError = null;
            } catch (syncError) {
              approvalError =
                syncError?.message ||
                "Unable to reconcile syllabus analysis state for this upload.";
              console.error(
                `Error reconciling syllabus analysis for admin upload ${doc.id}:`,
                syncError,
              );
            }
          }

          const matchedStandards = Array.isArray(approval?.matchedStandards)
            ? approval.matchedStandards
            : Array.isArray(report?.matched_standards)
              ? report.matched_standards
              : [];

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
            analysisStatus: reconciledAnalysisStatus,
            analysisOperationName: reconciledOperationName,
            analysisError: reconciledAnalysisError,
            analysisUpdatedAt: reconciledAnalysisUpdatedAt,
            outputPath: reconciledOutputPath,
            outputUpdatedAt: reconciledAnalysisUpdatedAt,
            outputFileName: reconciledOutputFileName,
            reportError,
            approval,
            approvalError,
            matchedCount: matchedStandards.length,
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
  },
);

/**
 * Update the editable syllabus review copy stored in Firestore.
 * @route PUT /admin/ai-mappings/:id/review
 * @access Private - requires admin role
 */
app.put(
  "/admin/ai-mappings/:id/review",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const approvalRef = getDb()
        .collection(SYLLABUS_APPROVAL_COLLECTION)
        .doc(id);
      const beforeSnapshot = await approvalRef.get();

      if (!beforeSnapshot.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "No syllabus approval mapping exists for this upload yet.",
        });
      }

      const matchedStandards = normalizeAiMatchedStandards(
        req.body?.matched_standards,
      );
      const currentData = beforeSnapshot.data() || {};
      const programYear = normalizeProgramYear(
        req.body?.year,
        currentData.year ?? currentData.Year ?? null,
      );
      const identityFallback = getStoredSyllabusCourseIdentity(currentData);
      const courseId = normalizeSyllabusCourseId(
        req.body?.course_id,
        identityFallback.CourseID,
      );
      const sectionId = normalizeSyllabusSectionId(
        req.body?.section_id,
        identityFallback.SectionID || courseId,
      );
      const courseName = normalizeSyllabusCourseName(
        req.body?.course_name,
        identityFallback.CourseName,
      );
      const sourceDocumentSemesterContext =
        !req.body?.semester && !currentData?.semester
          ? await deriveSyllabusSemesterFromUploadSource({
              file_name: currentData.file_name,
              storage_path: currentData.upload_storage_path,
              bucket_name: currentData.upload_bucket_name,
            })
          : null;
      const semester = await resolveSyllabusSemester({
        semester: req.body?.semester,
        sourceCourse: currentData.source_course,
        fileName: currentData.file_name,
        storagePath: currentData.upload_storage_path,
        courseId,
        courseName,
        documentText: sourceDocumentSemesterContext,
      });

      await approvalRef.set(
        {
          course_id: courseId,
          section_id: sectionId,
          course_name: courseName,
          year: programYear,
          semester: semester || null,
          matched_standards: matchedStandards,
          review_status: SYLLABUS_REVIEW_PENDING,
          reviewed_at: admin.firestore.FieldValue.delete(),
          reviewed_by: admin.firestore.FieldValue.delete(),
          approved_at: admin.firestore.FieldValue.delete(),
          approved_by: admin.firestore.FieldValue.delete(),
          denied_at: admin.firestore.FieldValue.delete(),
          denied_by: admin.firestore.FieldValue.delete(),
          updated_at: admin.firestore.FieldValue.serverTimestamp(),
          updated_by: req.user.email || null,
        },
        { merge: true },
      );

      await deleteApprovedSyllabusClientMapping(id);

      const afterSnapshot = await approvalRef.get();
      await writeAuditEntry({
        action: "update",
        collection: SYLLABUS_APPROVAL_COLLECTION,
        documentId: id,
        user: req.user,
        before: beforeSnapshot.data() || null,
        after: afterSnapshot.data() || null,
      });

      res.json({
        success: true,
        message: "Syllabus mapping review copy saved successfully.",
        approval: serializeSyllabusApprovalSnapshot(afterSnapshot),
      });
    } catch (error) {
      console.error("Error updating syllabus approval mapping:", error);
      res.status(500).json({
        error: "Review update failed",
        message:
          error?.message ||
          "Unable to update the syllabus approval mapping right now.",
      });
    }
  },
);

/**
 * Approve a syllabus mapping review copy.
 * @route POST /admin/ai-mappings/:id/approve
 * @access Private - requires admin role
 */
app.post(
  "/admin/ai-mappings/:id/approve",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const approvalRef = getDb()
        .collection(SYLLABUS_APPROVAL_COLLECTION)
        .doc(id);
      const beforeSnapshot = await approvalRef.get();

      if (!beforeSnapshot.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "No syllabus approval mapping exists for this upload yet.",
        });
      }

      const currentData = beforeSnapshot.data() || {};
      const storedIdentity = getStoredSyllabusCourseIdentity(currentData);
      const requestedCourseId = normalizeSyllabusCourseId(
        req.body?.course_id,
        storedIdentity.CourseID,
      );

      if (!requestedCourseId) {
        return res.status(400).json({
          error: "Course required",
          message:
            "Choose which registered course this syllabus should save to before approving it.",
        });
      }

      const registeredCourse =
        await findRegisteredCourseRecordByCourseId(requestedCourseId);

      if (!registeredCourse) {
        return res.status(409).json({
          error: "Course not registered",
          message: `Register ${requestedCourseId} first, then approve this syllabus mapping.`,
        });
      }

      const courseId = registeredCourse.CourseID || requestedCourseId;
      const programYear = normalizeProgramYear(
        registeredCourse.Year ?? registeredCourse.year,
        null,
      );

      if (!programYear) {
        return res.status(409).json({
          error: "Course year required",
          message: `Update ${courseId} with Program Year 1, 2, or 3 before approving this syllabus mapping.`,
        });
      }

      const courseName = normalizeSyllabusCourseName(
        req.body?.course_name,
        registeredCourse.CourseName || storedIdentity.CourseName,
      );
      const sectionId = normalizeSyllabusSectionId(
        req.body?.section_id,
        storedIdentity.SectionID || courseId,
      );
      const semester = normalizeSyllabusSemester(
        req.body?.semester,
        currentData.semester || registeredCourse.Timeline || null,
      );

      await approvalRef.set(
        {
          course_id: courseId,
          section_id: sectionId || courseId,
          course_name: courseName || registeredCourse.CourseName || null,
          year: programYear,
          semester: semester || null,
          linked_course_record_id: registeredCourse.id,
          review_status: SYLLABUS_REVIEW_APPROVED,
          reviewed_at: admin.firestore.FieldValue.serverTimestamp(),
          reviewed_by: req.user.email || null,
          approved_at: admin.firestore.FieldValue.serverTimestamp(),
          approved_by: req.user.email || null,
          denied_at: admin.firestore.FieldValue.delete(),
          denied_by: admin.firestore.FieldValue.delete(),
          updated_at: admin.firestore.FieldValue.serverTimestamp(),
          updated_by: req.user.email || null,
        },
        { merge: true },
      );

      const afterSnapshot = await approvalRef.get();
      await upsertApprovedSyllabusClientMapping(
        id,
        afterSnapshot.data() || {},
        req.user.email || null,
      );

      await writeAuditEntry({
        action: "approve",
        collection: SYLLABUS_APPROVAL_COLLECTION,
        documentId: id,
        user: req.user,
        before: beforeSnapshot.data() || null,
        after: afterSnapshot.data() || null,
      });

      res.json({
        success: true,
        message: "Syllabus mapping approved successfully.",
        approval: serializeSyllabusApprovalSnapshot(afterSnapshot),
      });
    } catch (error) {
      console.error("Error approving syllabus mapping:", error);
      res.status(500).json({
        error: "Approval failed",
        message:
          error?.message || "Unable to approve the syllabus mapping right now.",
      });
    }
  },
);

/**
 * Deny a syllabus mapping review copy.
 * @route POST /admin/ai-mappings/:id/deny
 * @access Private - requires admin role
 */
app.post(
  "/admin/ai-mappings/:id/deny",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const approvalRef = getDb()
        .collection(SYLLABUS_APPROVAL_COLLECTION)
        .doc(id);
      const beforeSnapshot = await approvalRef.get();

      if (!beforeSnapshot.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "No syllabus approval mapping exists for this upload yet.",
        });
      }

      await approvalRef.set(
        {
          review_status: SYLLABUS_REVIEW_DENIED,
          reviewed_at: admin.firestore.FieldValue.serverTimestamp(),
          reviewed_by: req.user.email || null,
          denied_at: admin.firestore.FieldValue.serverTimestamp(),
          denied_by: req.user.email || null,
          approved_at: admin.firestore.FieldValue.delete(),
          approved_by: admin.firestore.FieldValue.delete(),
          updated_at: admin.firestore.FieldValue.serverTimestamp(),
          updated_by: req.user.email || null,
        },
        { merge: true },
      );

      await deleteApprovedSyllabusClientMapping(id);

      const afterSnapshot = await approvalRef.get();
      await writeAuditEntry({
        action: "deny",
        collection: SYLLABUS_APPROVAL_COLLECTION,
        documentId: id,
        user: req.user,
        before: beforeSnapshot.data() || null,
        after: afterSnapshot.data() || null,
      });

      res.json({
        success: true,
        message: "Syllabus mapping denied.",
        approval: serializeSyllabusApprovalSnapshot(afterSnapshot),
      });
    } catch (error) {
      console.error("Error denying syllabus mapping:", error);
      res.status(500).json({
        error: "Deny failed",
        message:
          error?.message || "Unable to deny the syllabus mapping right now.",
      });
    }
  },
);

/**
 * Return a reviewed syllabus mapping to the pending queue.
 * @route POST /admin/ai-mappings/:id/reevaluate
 * @access Private - requires admin role
 */
app.post(
  "/admin/ai-mappings/:id/reevaluate",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const approvalRef = getDb()
        .collection(SYLLABUS_APPROVAL_COLLECTION)
        .doc(id);
      const beforeSnapshot = await approvalRef.get();

      if (!beforeSnapshot.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "No syllabus approval mapping exists for this upload yet.",
        });
      }

      await approvalRef.set(
        {
          review_status: SYLLABUS_REVIEW_PENDING,
          reviewed_at: admin.firestore.FieldValue.delete(),
          reviewed_by: admin.firestore.FieldValue.delete(),
          approved_at: admin.firestore.FieldValue.delete(),
          approved_by: admin.firestore.FieldValue.delete(),
          denied_at: admin.firestore.FieldValue.delete(),
          denied_by: admin.firestore.FieldValue.delete(),
          updated_at: admin.firestore.FieldValue.serverTimestamp(),
          updated_by: req.user.email || null,
        },
        { merge: true },
      );

      await deleteApprovedSyllabusClientMapping(id);

      const afterSnapshot = await approvalRef.get();
      await writeAuditEntry({
        action: "reevaluate",
        collection: SYLLABUS_APPROVAL_COLLECTION,
        documentId: id,
        user: req.user,
        before: beforeSnapshot.data() || null,
        after: afterSnapshot.data() || null,
      });

      res.json({
        success: true,
        message: "Syllabus mapping moved back to pending review.",
        approval: serializeSyllabusApprovalSnapshot(afterSnapshot),
      });
    } catch (error) {
      console.error("Error reevaluating syllabus mapping:", error);
      res.status(500).json({
        error: "Reevaluate failed",
        message:
          error?.message ||
          "Unable to move the syllabus mapping back to pending review right now.",
      });
    }
  },
);

/**
 * Replace the original source file for an admin upload and rerun analysis for that same upload.
 * @route POST /admin/uploads/:id/replace
 * @access Private - requires admin role
 */
app.post(
  "/admin/uploads/:id/replace",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { fileName, mimeType, fileContentBase64 } = req.body || {};
      const customGeminiApiKey = getCustomGeminiApiKeyFromRequest(req);
      const documentRef = getDb().collection("Admin_Uploads").doc(id);
      const beforeSnapshot = await documentRef.get();

      if (!beforeSnapshot.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "Admin upload not found.",
        });
      }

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
      } catch (decodeError) {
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

      const beforeData = beforeSnapshot.data() || {};
      const bucketName =
        String(beforeData.bucket_name || "").trim() ||
        getDefaultStorageBucketName();
      const bucket = bucketName
        ? admin.storage().bucket(bucketName)
        : getAdminUploadBucket();
      const newStoragePath = buildAdminUploadStoragePath(fileName);
      const deletedWorkingCopy =
        await deleteAdminUploadWorkingCopy(beforeSnapshot);

      await bucket.file(newStoragePath).save(fileBuffer, {
        resumable: false,
        contentType: mimeType || "application/octet-stream",
        metadata: {
          metadata: {
            originalFileName: fileName,
            uploadedByUid: req.user.uid,
            uploadedByEmail: req.user.email || "",
            replacedUploadId: id,
          },
        },
      });

      const oldStoragePath = String(beforeData.storage_path || "").trim();
      const clearedDerivedData =
        await clearAdminUploadDerivedData(beforeSnapshot);

      if (oldStoragePath && oldStoragePath !== newStoragePath) {
        try {
          await bucket.file(oldStoragePath).delete({ ignoreNotFound: true });
        } catch (deleteSourceError) {
          console.error(
            "Error deleting replaced admin upload source object:",
            deleteSourceError,
          );
        }
      }

      await documentRef.set(
        {
          file_name: fileName,
          file_extension: extension,
          mime_type: mimeType || null,
          size_bytes: fileBuffer.length,
          storage_path: newStoragePath,
          bucket_name: bucket.name,
          uploaded_by_uid: req.user.uid,
          uploaded_by_email: req.user.email || null,
          uploaded_at: admin.firestore.FieldValue.serverTimestamp(),
          analysis_status: "queued",
          analysis_operation_name: null,
          analysis_error: null,
          analysis_updated_at: admin.firestore.FieldValue.serverTimestamp(),
          analysis_storage_path: null,
          analysis_bucket_name: null,
          analysis_file_name: null,
          analysis_source_mode: "original",
          editable_working_copy_path: null,
          editable_working_copy_bucket_name: null,
          editable_working_copy_updated_at: null,
          editable_working_copy_updated_by: null,
          editable_working_copy_char_count: null,
          updated_at: admin.firestore.FieldValue.serverTimestamp(),
          updated_by: req.user.email || null,
        },
        { merge: true },
      );

      const analysis = await triggerAiAlignmentForUploadDocument(documentRef, {
        customGeminiApiKey,
      });
      const afterSnapshot = await documentRef.get();

      await writeAuditEntry({
        action: "replace_file",
        collection: "Admin_Uploads",
        documentId: id,
        user: req.user,
        before: beforeSnapshot.data() || null,
        after: afterSnapshot.data() || null,
      });

      res.json({
        success: true,
        id,
        storagePath: newStoragePath,
        bucket: bucket.name,
        sizeBytes: fileBuffer.length,
        deletedWorkingCopy: deletedWorkingCopy.deleted,
        deletedOutputCount: clearedDerivedData.deletedOutputCount,
        deletedOutputPaths: clearedDerivedData.deletedOutputPaths,
        analysis,
        message:
          "Source syllabus replaced and analysis restarted for this upload.",
      });
    } catch (error) {
      console.error("Error replacing admin upload source file:", error);
      res.status(500).json({
        error: "Replace failed",
        message:
          error?.message ||
          "Unable to replace the source syllabus file right now.",
      });
    }
  },
);

/**
 * Rerun analysis for one existing admin upload.
 * @route POST /admin/uploads/:id/rerun
 * @access Private - requires admin role
 */
app.post(
  "/admin/uploads/:id/rerun",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const customGeminiApiKey = getCustomGeminiApiKeyFromRequest(req);
      const documentRef = getDb().collection("Admin_Uploads").doc(id);
      const beforeSnapshot = await documentRef.get();

      if (!beforeSnapshot.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "Admin upload not found.",
        });
      }

      const clearedDerivedData =
        await clearAdminUploadDerivedData(beforeSnapshot);

      await documentRef.set(
        {
          analysis_storage_path: null,
          analysis_bucket_name: null,
          analysis_file_name: null,
          analysis_source_mode: "original",
          analysis_status: "queued",
          analysis_operation_name: null,
          analysis_error: null,
          analysis_updated_at: admin.firestore.FieldValue.serverTimestamp(),
          updated_at: admin.firestore.FieldValue.serverTimestamp(),
          updated_by: req.user.email || null,
        },
        { merge: true },
      );

      const analysis = await triggerAiAlignmentForUploadDocument(documentRef, {
        customGeminiApiKey,
      });
      const afterSnapshot = await documentRef.get();

      await writeAuditEntry({
        action: "rerun_analysis",
        collection: "Admin_Uploads",
        documentId: id,
        user: req.user,
        before: beforeSnapshot.data() || null,
        after: afterSnapshot.data() || null,
      });

      res.json({
        success: true,
        id,
        deletedOutputCount: clearedDerivedData.deletedOutputCount,
        deletedOutputPaths: clearedDerivedData.deletedOutputPaths,
        analysis,
        message: "Analysis restarted for this upload.",
      });
    } catch (error) {
      console.error("Error rerunning admin upload analysis:", error);
      res.status(500).json({
        error: "Rerun failed",
        message:
          error?.message ||
          "Unable to rerun analysis for this upload right now.",
      });
    }
  },
);

/**
 * Stream the original admin-uploaded syllabus file for an AI mapping report.
 * @route GET /admin/uploads/:id/file
 * @access Private - requires admin role
 */
app.get(
  "/admin/uploads/:id/file",
  verifyToken,
  requireRole("admin"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const documentSnapshot = await getDb()
        .collection("Admin_Uploads")
        .doc(id)
        .get();

      if (!documentSnapshot.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "Admin upload not found.",
        });
      }

      const source = await downloadAdminUploadSource(documentSnapshot);

      res.set("Content-Type", source.mimeType);
      res.set("Content-Length", String(source.buffer.length));
      res.set(
        "Content-Disposition",
        `inline; filename="${source.safeFileName}"`,
      );
      res.set("Cache-Control", "private, max-age=300");
      res.send(source.buffer);
    } catch (error) {
      if (
        error?.code === "missing-storage-path" ||
        error?.code === "storage-object-not-found"
      ) {
        return res.status(404).json({
          error: "Not found",
          message: error.message,
        });
      }
      console.error("Error streaming admin upload source file:", error);
      res.status(500).json({
        error: "File open failed",
        message: error?.message || "Unable to open the source syllabus file.",
      });
    }
  },
);

/**
 * Build an embedded preview payload for an admin-uploaded syllabus file.
 * @route GET /admin/uploads/:id/preview
 * @access Private - requires admin role
 */
app.get(
  "/admin/uploads/:id/preview",
  verifyToken,
  requireRole("admin"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const documentSnapshot = await getDb()
        .collection("Admin_Uploads")
        .doc(id)
        .get();

      if (!documentSnapshot.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "Admin upload not found.",
        });
      }

      const source = await downloadAdminUploadSource(documentSnapshot);
      const preview = await buildAdminUploadSourcePreview(source);

      res.set("Cache-Control", "private, max-age=60");
      res.json({
        success: true,
        uploadId: id,
        fileName: source.fileName,
        extension: source.extension,
        mimeType: source.mimeType,
        viewerType: preview.viewerType,
        html: preview.html || null,
        text: preview.text || null,
        message: preview.message || null,
      });
    } catch (error) {
      if (
        error?.code === "missing-storage-path" ||
        error?.code === "storage-object-not-found"
      ) {
        return res.status(404).json({
          error: "Not found",
          message: error.message,
        });
      }
      console.error("Error building admin upload preview:", error);
      res.status(500).json({
        error: "Preview failed",
        message:
          error?.message || "Unable to preview the source syllabus file.",
      });
    }
  },
);

/**
 * Load the editable working copy for an admin-uploaded syllabus source.
 * @route GET /admin/uploads/:id/editable
 * @access Private - requires admin role
 */
app.get(
  "/admin/uploads/:id/editable",
  verifyToken,
  requireRole("admin"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const documentSnapshot = await getDb()
        .collection("Admin_Uploads")
        .doc(id)
        .get();

      if (!documentSnapshot.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "Admin upload not found.",
        });
      }

      const editable = await buildAdminUploadEditablePayload(documentSnapshot);

      res.set("Cache-Control", "private, max-age=30");
      res.json({
        success: true,
        ...editable,
      });
    } catch (error) {
      if (
        error?.code === "missing-storage-path" ||
        error?.code === "storage-object-not-found"
      ) {
        return res.status(404).json({
          error: "Not found",
          message: error.message,
        });
      }
      console.error("Error loading admin upload editable working copy:", error);
      res.status(500).json({
        error: "Editable load failed",
        message:
          error?.message ||
          "Unable to load the editable working copy right now.",
      });
    }
  },
);

/**
 * Save the editable working copy for an admin-uploaded syllabus source.
 * @route PUT /admin/uploads/:id/editable
 * @access Private - requires admin role
 */
app.put(
  "/admin/uploads/:id/editable",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const text = typeof req.body?.text === "string" ? req.body.text : null;

      if (text === null) {
        return res.status(400).json({
          error: "Validation error",
          message: "text is required.",
        });
      }

      const documentRef = getDb().collection("Admin_Uploads").doc(id);
      const beforeSnapshot = await documentRef.get();

      if (!beforeSnapshot.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "Admin upload not found.",
        });
      }

      await persistAdminUploadWorkingCopy(documentRef, beforeSnapshot, {
        text,
        user: req.user,
      });

      const afterSnapshot = await documentRef.get();
      const editable = await buildAdminUploadEditablePayload(afterSnapshot);

      await writeAuditEntry({
        action: "save_working_copy",
        collection: "Admin_Uploads",
        documentId: id,
        user: req.user,
        before: beforeSnapshot.data() || null,
        after: afterSnapshot.data() || null,
      });

      res.json({
        success: true,
        message: "Working copy saved.",
        ...editable,
      });
    } catch (error) {
      if (
        error?.code === "empty-working-copy" ||
        error?.code === "working-copy-too-large"
      ) {
        return res
          .status(error.code === "working-copy-too-large" ? 413 : 400)
          .json({
            error: "Validation error",
            message: error.message,
          });
      }
      console.error("Error saving admin upload working copy:", error);
      res.status(500).json({
        error: "Save failed",
        message: error?.message || "Unable to save the working copy right now.",
      });
    }
  },
);

/**
 * Load the current and draft mapping comparison for an admin-uploaded syllabus working copy.
 * @route GET /admin/uploads/:id/preview-edited-analysis
 * @access Private - requires admin role
 */
app.get(
  "/admin/uploads/:id/preview-edited-analysis",
  verifyToken,
  requireRole("admin"),
  async (req, res) => {
    try {
      const { id } = req.params;
      let documentSnapshot = await getDb()
        .collection("Admin_Uploads")
        .doc(id)
        .get();

      if (!documentSnapshot.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "Admin upload not found.",
        });
      }

      const data = documentSnapshot.data() || {};
      const currentMapping =
        await resolveCurrentAdminUploadMapping(documentSnapshot);
      const previewInputPath =
        String(data.preview_analysis_storage_path || "").trim() || null;
      const previewOutputPath =
        String(data.preview_output_path || "").trim() || null;
      const previewStem = sanitizeReportStem(
        path.posix.basename(
          previewOutputPath || previewInputPath || "",
          path.posix.extname(previewOutputPath || previewInputPath || ""),
        ),
      );

      let previewStatus =
        String(data.preview_analysis_status || "").trim() || "not_started";
      let previewOperationName =
        String(data.preview_analysis_operation_name || "").trim() || null;
      let previewError =
        String(data.preview_analysis_error || "").trim() || null;
      let previewUpdatedAt = toIsoString(data.preview_analysis_updated_at);
      let draftMapping = null;
      let previewResolvedOutputPath = previewOutputPath;

      if (previewStem) {
        const previewBucketName =
          String(data.preview_analysis_bucket_name || "").trim() ||
          getAdminUploadAnalysisBucketName(data);
        const previewPrefix = normalizePrefix(
          String(data.preview_output_prefix || "").trim() ||
            AI_ALIGNMENT_PREVIEW_OUTPUT_PREFIX,
        );
        const outputCandidatesByStem = await getAiOutputCandidatesByStem(
          getStorageBucket(getAiOutputBucketName(previewBucketName)),
          previewPrefix,
          [previewStem],
        );
        const resolvedOutput = await selectPreferredAiOutput(
          outputCandidatesByStem.get(previewStem) || [],
        );

        if (
          resolvedOutput.report ||
          resolvedOutput.outputError ||
          resolvedOutput.reportError
        ) {
          const reconciliation = await reconcileAdminUploadPreviewAnalysisState(
            {
              documentSnapshot,
              report: resolvedOutput.report,
              failureMessage:
                resolvedOutput.outputError ||
                resolvedOutput.reportError ||
                null,
              outputInfo: resolvedOutput.outputInfo,
            },
          );

          documentSnapshot = await documentSnapshot.ref.get();
          previewStatus = reconciliation.analysisStatus;
          previewOperationName = null;
          previewError = reconciliation.analysisError;
          previewUpdatedAt = reconciliation.analysisUpdatedAt;
          previewResolvedOutputPath = reconciliation.outputPath;

          if (resolvedOutput.report) {
            const normalizedPreviewReport = normalizeAiReportForApproval(
              resolvedOutput.report,
            );
            draftMapping = {
              source: "preview_output",
              reviewStatus: null,
              course: normalizedPreviewReport.course || null,
              matchedStandards: normalizedPreviewReport.matched_standards,
              updatedAt: reconciliation.analysisUpdatedAt,
              outputPath: reconciliation.outputPath,
            };
          }
        }
      }

      const comparison = draftMapping
        ? buildAiMappingDifferencePayload(
            currentMapping?.matchedStandards || [],
            draftMapping.matchedStandards || [],
          )
        : {
            differences: [],
            summary: {
              added: 0,
              removed: 0,
              changed: 0,
              unchanged: 0,
            },
          };

      res.set("Cache-Control", "private, max-age=10");
      res.json({
        success: true,
        uploadId: id,
        status: previewStatus,
        operationName: previewOperationName,
        error: previewError,
        updatedAt: previewUpdatedAt,
        previewOutputPath: previewResolvedOutputPath,
        currentMapping,
        draftMapping,
        differences: comparison.differences,
        summary: comparison.summary,
        message:
          previewStatus === "completed"
            ? "Draft mapping preview is ready."
            : previewStatus === "analysis_failed"
              ? previewError || "Draft mapping preview failed."
              : previewStatus === "triggered" || previewStatus === "queued"
                ? "Draft mapping preview is running."
                : "No draft mapping preview has been generated yet.",
      });
    } catch (error) {
      console.error("Error loading edited syllabus mapping preview:", error);
      res.status(500).json({
        error: "Preview load failed",
        message:
          error?.message ||
          "Unable to load the edited syllabus mapping preview right now.",
      });
    }
  },
);

/**
 * Start a draft mapping preview from the editable working copy without replacing the official mapping.
 * @route POST /admin/uploads/:id/preview-edited-analysis
 * @access Private - requires admin role
 */
app.post(
  "/admin/uploads/:id/preview-edited-analysis",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const suppliedText =
        typeof req.body?.text === "string" ? req.body.text : null;
      const customGeminiApiKey = getCustomGeminiApiKeyFromRequest(req);
      const documentRef = getDb().collection("Admin_Uploads").doc(id);
      const beforeSnapshot = await documentRef.get();

      if (!beforeSnapshot.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "Admin upload not found.",
        });
      }

      let workingText = suppliedText;
      let latestSnapshot = beforeSnapshot;

      if (workingText !== null) {
        await persistAdminUploadWorkingCopy(documentRef, beforeSnapshot, {
          text: workingText,
          user: req.user,
        });
        latestSnapshot = await documentRef.get();
      } else {
        const editable = await buildAdminUploadEditablePayload(beforeSnapshot);
        if (!editable.editable || !String(editable.text || "").trim()) {
          return res.status(400).json({
            error: "Validation error",
            message:
              "No editable working copy is available for this upload yet.",
          });
        }
        workingText = editable.text;
      }

      const latestData = latestSnapshot.data() || {};
      const analysisBucketName = getAdminUploadAnalysisBucketName(latestData);
      const analysisBucket = getStorageBucket(analysisBucketName);
      const previewFileName = `${sanitizeReportStem(path.posix.parse(String(latestData.file_name || id)).name) || id}_preview.docx`;
      const previewStoragePath = buildAdminUploadPreviewAnalysisStoragePath(
        id,
        previewFileName,
      );
      const clearedPreviewData =
        await clearAdminUploadPreviewDerivedData(latestSnapshot);
      const docxBuffer = buildMinimalDocxBuffer(workingText);

      await analysisBucket.file(previewStoragePath).save(docxBuffer, {
        resumable: false,
        contentType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        metadata: {
          metadata: {
            previewUploadId: id,
            generatedByUid: req.user.uid,
            generatedByEmail: req.user.email || "",
            sourceFileName: String(latestData.file_name || ""),
          },
        },
      });

      await documentRef.set(
        {
          preview_analysis_storage_path: previewStoragePath,
          preview_analysis_bucket_name: analysisBucket.name,
          preview_analysis_file_name: previewFileName,
          preview_output_prefix: normalizePrefix(
            AI_ALIGNMENT_PREVIEW_OUTPUT_PREFIX,
          ),
          preview_output_path: null,
          preview_output_file_name: null,
          preview_output_updated_at: admin.firestore.FieldValue.delete(),
          preview_analysis_status: "queued",
          preview_analysis_operation_name: null,
          preview_analysis_error: null,
          preview_analysis_updated_at:
            admin.firestore.FieldValue.serverTimestamp(),
          preview_requested_by: req.user.email || null,
          preview_requested_at: admin.firestore.FieldValue.serverTimestamp(),
          updated_at: admin.firestore.FieldValue.serverTimestamp(),
          updated_by: req.user.email || null,
        },
        { merge: true },
      );

      let analysis = {
        status: "queued",
        operationName: null,
        error: null,
      };

      try {
        const triggerResult = await triggerAiAlignmentJob({
          bucketName: analysisBucket.name,
          storagePath: previewStoragePath,
          documentId: "",
          customGeminiApiKey,
          outputPrefix: AI_ALIGNMENT_PREVIEW_OUTPUT_PREFIX,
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
          preview_analysis_status: analysis.status,
          preview_analysis_operation_name: analysis.operationName || null,
          preview_analysis_error: analysis.error || null,
          preview_analysis_updated_at:
            admin.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true },
      );

      const afterSnapshot = await documentRef.get();
      await writeAuditEntry({
        action: "preview_analysis_from_editor",
        collection: "Admin_Uploads",
        documentId: id,
        user: req.user,
        before: beforeSnapshot.data() || null,
        after: afterSnapshot.data() || null,
      });

      res.json({
        success: true,
        id,
        previewAnalysisStoragePath: previewStoragePath,
        deletedPreviewOutputCount: clearedPreviewData.deletedPreviewOutputCount,
        deletedPreviewOutputPaths: clearedPreviewData.deletedPreviewOutputPaths,
        analysis,
        message:
          analysis.status === "triggered"
            ? "Draft mapping preview started from the working copy."
            : "Draft mapping preview could not be started.",
      });
    } catch (error) {
      if (
        error?.code === "empty-working-copy" ||
        error?.code === "working-copy-too-large"
      ) {
        return res
          .status(error.code === "working-copy-too-large" ? 413 : 400)
          .json({
            error: "Validation error",
            message: error.message,
          });
      }
      console.error("Error starting edited syllabus mapping preview:", error);
      res.status(500).json({
        error: "Preview start failed",
        message:
          error?.message ||
          "Unable to start the edited syllabus mapping preview right now.",
      });
    }
  },
);

/**
 * Rerun AI analysis from the saved editable working copy for one admin upload.
 * @route POST /admin/uploads/:id/rerun-edited
 * @access Private - requires admin role
 */
app.post(
  "/admin/uploads/:id/rerun-edited",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const suppliedText =
        typeof req.body?.text === "string" ? req.body.text : null;
      const customGeminiApiKey = getCustomGeminiApiKeyFromRequest(req);
      const documentRef = getDb().collection("Admin_Uploads").doc(id);
      const beforeSnapshot = await documentRef.get();

      if (!beforeSnapshot.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "Admin upload not found.",
        });
      }

      let workingText = suppliedText;
      let latestSnapshot = beforeSnapshot;

      if (workingText !== null) {
        await persistAdminUploadWorkingCopy(documentRef, beforeSnapshot, {
          text: workingText,
          user: req.user,
        });
        latestSnapshot = await documentRef.get();
      } else {
        const editable = await buildAdminUploadEditablePayload(beforeSnapshot);
        if (!editable.editable || !String(editable.text || "").trim()) {
          return res.status(400).json({
            error: "Validation error",
            message:
              "No editable working copy is available for this upload yet.",
          });
        }
        workingText = editable.text;
      }

      const latestData = latestSnapshot.data() || {};
      const analysisBucketName = getAdminUploadAnalysisBucketName(latestData);
      const analysisBucket = getStorageBucket(analysisBucketName);
      const analysisFileName = `${sanitizeReportStem(path.posix.parse(String(latestData.file_name || id)).name) || id}_working_copy.docx`;
      const analysisStoragePath = buildAdminUploadEditedAnalysisStoragePath(
        id,
        analysisFileName,
      );
      const clearedDerivedData =
        await clearAdminUploadDerivedData(latestSnapshot);
      const docxBuffer = buildMinimalDocxBuffer(workingText);

      await analysisBucket.file(analysisStoragePath).save(docxBuffer, {
        resumable: false,
        contentType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        metadata: {
          metadata: {
            uploadId: id,
            generatedByUid: req.user.uid,
            generatedByEmail: req.user.email || "",
            sourceFileName: String(latestData.file_name || ""),
          },
        },
      });

      await documentRef.set(
        {
          analysis_storage_path: analysisStoragePath,
          analysis_bucket_name: analysisBucket.name,
          analysis_file_name: analysisFileName,
          analysis_source_mode: "working_copy",
          analysis_status: "queued",
          analysis_operation_name: null,
          analysis_error: null,
          analysis_updated_at: admin.firestore.FieldValue.serverTimestamp(),
          updated_at: admin.firestore.FieldValue.serverTimestamp(),
          updated_by: req.user.email || null,
        },
        { merge: true },
      );

      const analysis = await triggerAiAlignmentForUploadDocument(documentRef, {
        customGeminiApiKey,
      });
      const afterSnapshot = await documentRef.get();

      await writeAuditEntry({
        action: "rerun_analysis_from_editor",
        collection: "Admin_Uploads",
        documentId: id,
        user: req.user,
        before: beforeSnapshot.data() || null,
        after: afterSnapshot.data() || null,
      });

      res.json({
        success: true,
        id,
        analysisStoragePath,
        deletedOutputCount: clearedDerivedData.deletedOutputCount,
        deletedOutputPaths: clearedDerivedData.deletedOutputPaths,
        analysis,
        message: "Analysis restarted from the saved working copy.",
      });
    } catch (error) {
      if (
        error?.code === "empty-working-copy" ||
        error?.code === "working-copy-too-large"
      ) {
        return res
          .status(error.code === "working-copy-too-large" ? 413 : 400)
          .json({
            error: "Validation error",
            message: error.message,
          });
      }
      console.error(
        "Error rerunning admin upload analysis from working copy:",
        error,
      );
      res.status(500).json({
        error: "Rerun failed",
        message:
          error?.message ||
          "Unable to rerun analysis from the saved working copy right now.",
      });
    }
  },
);

/**
 * Promote the saved editable working copy so it becomes the official source file.
 * @route POST /admin/uploads/:id/promote-edited
 * @access Private - requires admin role
 */
app.post(
  "/admin/uploads/:id/promote-edited",
  strictRateLimit,
  verifyToken,
  requireRole("admin"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const suppliedText =
        typeof req.body?.text === "string" ? req.body.text : null;
      const customGeminiApiKey = getCustomGeminiApiKeyFromRequest(req);
      const documentRef = getDb().collection("Admin_Uploads").doc(id);
      const beforeSnapshot = await documentRef.get();

      if (!beforeSnapshot.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "Admin upload not found.",
        });
      }

      let workingText = suppliedText;
      let latestSnapshot = beforeSnapshot;

      if (workingText !== null) {
        await persistAdminUploadWorkingCopy(documentRef, beforeSnapshot, {
          text: workingText,
          user: req.user,
        });
        latestSnapshot = await documentRef.get();
      } else {
        const editable = await buildAdminUploadEditablePayload(beforeSnapshot);
        if (!editable.editable || !String(editable.text || "").trim()) {
          return res.status(400).json({
            error: "Validation error",
            message:
              "No editable working copy is available for this upload yet.",
          });
        }
        workingText = editable.text;
      }

      const latestData = latestSnapshot.data() || {};
      const sourceBucketName = getAdminUploadBucketName(latestData);
      const sourceBucket = getStorageBucket(sourceBucketName);
      const promotedFileName = buildPromotedAdminUploadFileName(
        String(latestData.file_name || ""),
        id,
      );
      const newStoragePath = buildAdminUploadStoragePath(promotedFileName);
      const oldStoragePath = String(latestData.storage_path || "").trim();
      const docxBuffer = buildMinimalDocxBuffer(workingText);

      await sourceBucket.file(newStoragePath).save(docxBuffer, {
        resumable: false,
        contentType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        metadata: {
          metadata: {
            uploadId: id,
            promotedByUid: req.user.uid,
            promotedByEmail: req.user.email || "",
            previousSourcePath: oldStoragePath,
          },
        },
      });

      const clearedDerivedData =
        await clearAdminUploadDerivedData(latestSnapshot);

      if (oldStoragePath && oldStoragePath !== newStoragePath) {
        try {
          await sourceBucket
            .file(oldStoragePath)
            .delete({ ignoreNotFound: true });
        } catch (deleteSourceError) {
          console.error(
            "Error deleting previous official source file:",
            deleteSourceError,
          );
        }
      }

      await documentRef.set(
        {
          file_name: promotedFileName,
          file_extension: "docx",
          mime_type:
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          size_bytes: docxBuffer.length,
          storage_path: newStoragePath,
          bucket_name: sourceBucket.name,
          analysis_storage_path: null,
          analysis_bucket_name: null,
          analysis_file_name: null,
          analysis_source_mode: "original",
          analysis_status: "queued",
          analysis_operation_name: null,
          analysis_error: null,
          analysis_updated_at: admin.firestore.FieldValue.serverTimestamp(),
          promoted_from_working_copy_at:
            admin.firestore.FieldValue.serverTimestamp(),
          promoted_from_working_copy_by: req.user.email || null,
          updated_at: admin.firestore.FieldValue.serverTimestamp(),
          updated_by: req.user.email || null,
        },
        { merge: true },
      );

      const analysis = await triggerAiAlignmentForUploadDocument(documentRef, {
        customGeminiApiKey,
      });
      const afterSnapshot = await documentRef.get();

      await writeAuditEntry({
        action: "promote_working_copy",
        collection: "Admin_Uploads",
        documentId: id,
        user: req.user,
        before: beforeSnapshot.data() || null,
        after: afterSnapshot.data() || null,
      });

      res.json({
        success: true,
        id,
        fileName: promotedFileName,
        storagePath: newStoragePath,
        bucket: sourceBucket.name,
        sizeBytes: docxBuffer.length,
        deletedOutputCount: clearedDerivedData.deletedOutputCount,
        deletedOutputPaths: clearedDerivedData.deletedOutputPaths,
        analysis,
        message:
          "The edited working copy is now the official source file for this upload.",
      });
    } catch (error) {
      if (
        error?.code === "empty-working-copy" ||
        error?.code === "working-copy-too-large"
      ) {
        return res
          .status(error.code === "working-copy-too-large" ? 413 : 400)
          .json({
            error: "Validation error",
            message: error.message,
          });
      }
      console.error("Error promoting admin upload working copy:", error);
      res.status(500).json({
        error: "Promote failed",
        message:
          error?.message ||
          "Unable to replace the official source file with the working copy right now.",
      });
    }
  },
);

/**
 * Locate AI evidence chunks within the original uploaded syllabus file.
 * @route GET /admin/uploads/:id/chunks
 * @access Private - requires admin role
 */
app.get(
  "/admin/uploads/:id/chunks",
  verifyToken,
  requireRole("admin"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const documentSnapshot = await getDb()
        .collection("Admin_Uploads")
        .doc(id)
        .get();

      if (!documentSnapshot.exists) {
        return res.status(404).json({
          error: "Not found",
          message: "Admin upload not found.",
        });
      }

      const requestedChunkIds = String(req.query.ids || "")
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean);
      const source = await downloadAdminUploadSource(documentSnapshot);

      if (source.extension !== "pdf") {
        return res.json({
          success: true,
          uploadId: id,
          supported: false,
          message:
            "Chunk-to-page lookup is currently available for PDF uploads only.",
          chunks: [],
        });
      }

      const chunks = await buildPdfChunkLookup(
        source.buffer,
        requestedChunkIds,
      );

      res.json({
        success: true,
        uploadId: id,
        supported: true,
        message: null,
        chunks,
      });
    } catch (error) {
      if (
        error?.code === "missing-storage-path" ||
        error?.code === "storage-object-not-found"
      ) {
        return res.status(404).json({
          error: "Not found",
          message: error.message,
        });
      }
      console.error("Error locating admin upload chunks:", error);
      res.status(500).json({
        error: "Chunk lookup failed",
        message:
          error?.message || "Unable to locate evidence chunks for this upload.",
      });
    }
  },
);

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
      const customGeminiApiKey = getCustomGeminiApiKeyFromRequest(req);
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
        { customGeminiApiKey },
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
      const customGeminiApiKey = getCustomGeminiApiKeyFromRequest(req);
      const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
      const ids = Array.from(
        new Set(
          rawIds.map((value) => String(value || "").trim()).filter(Boolean),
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
        const documentSnapshot = await getDb()
          .collection("Admin_Uploads")
          .doc(id)
          .get();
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

      const rerun = await triggerAiAlignmentRerunForRemainingUploads(
        rerunBucketName,
        {
          customGeminiApiKey,
        },
      );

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
      const customGeminiApiKey = getCustomGeminiApiKeyFromRequest(req);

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
            customGeminiApiKey,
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
          console.error(
            "Error triggering local admin upload analysis:",
            triggerError,
          );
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

      const documentRef = await getDb()
        .collection("Admin_Uploads")
        .add({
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
          customGeminiApiKey,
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

const aiAlignmentOutputStorageBuilder = process.env.AI_ALIGNMENT_OUTPUT_BUCKET
  ? functions
      .region(AI_ALIGNMENT_JOB_REGION)
      .storage.bucket(process.env.AI_ALIGNMENT_OUTPUT_BUCKET)
  : functions.region(AI_ALIGNMENT_JOB_REGION).storage;

export const reconcileAiAlignmentOutput = aiAlignmentOutputStorageBuilder
  .object()
  .onFinalize(async (object) => {
    const outputPath = String(object?.name || "").trim();
    const outputBucketName = String(object?.bucket || "").trim();
    const outputPrefix = normalizePrefix(AI_ALIGNMENT_OUTPUT_PREFIX);

    if (!outputPath || !outputPath.endsWith(".json")) {
      return null;
    }

    if (outputPrefix && !outputPath.startsWith(`${outputPrefix}/`)) {
      return null;
    }

    if (String(object?.metageneration || "1") !== "1") {
      return null;
    }

    const uploadSnapshot = await findAdminUploadSnapshotForAiOutput({
      outputPath,
      metadata: object?.metadata || {},
    });

    if (!uploadSnapshot?.exists) {
      console.warn(
        `AI output finalized without a matching admin upload: ${outputBucketName}/${outputPath}`,
      );
      return null;
    }

    const outputBucket = outputBucketName
      ? admin.storage().bucket(outputBucketName)
      : admin.storage().bucket();
    const resolvedOutput = await resolveAiMappingOutputFromFile(
      outputBucket.file(outputPath),
      {
        name: outputPath,
        updatedAt: object?.updated || null,
        createdAt: object?.timeCreated || null,
      },
    );

    await reconcileAdminUploadAnalysisState({
      documentSnapshot: uploadSnapshot,
      report: resolvedOutput.report,
      failureMessage: resolvedOutput.failureMessage,
      outputInfo: resolvedOutput.outputInfo,
      actorEmail: "system",
    });

    return null;
  });

export const api = functions
  .runWith({ secrets: ["GEMINI"] })
  .https.onRequest(app);

// Export Express app for testing
export { app as _testApp };
