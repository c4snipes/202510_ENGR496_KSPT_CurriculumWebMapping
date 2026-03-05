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

app.get("/courses", optionalAuth, async (req, res) => {
  try {
    const snapshot = await getDb().collection("Courses_Objectives").get();
    const data = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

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