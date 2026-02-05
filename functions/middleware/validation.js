/**
 * Input Validation Schemas and Middleware
 *
 * Uses Joi for declarative schema validation on API endpoints.
 * Validates request bodies, strips unknown fields, and provides detailed error messages.
 *
 * All schemas are loaded lazily via getter functions to avoid
 * pulling in Joi at module-load time (which would exceed Firebase
 * deploy's 10-second timeout).
 */

// ---------------------------------------------------------------------------
// Lazy Joi loader – keeps the heavy `joi` package out of the top-level import
// ---------------------------------------------------------------------------
let _Joi;
async function getJoi() {
  if (!_Joi) {
    const mod = await import("joi");
    _Joi = mod.default;
  }
  return _Joi;
}

// ============================================================================
// LAZY SCHEMA GETTERS
// ============================================================================

/**
 * Course validation schema
 * Fields match Firestore Courses_Objectives collection:
 *   CourseID, CourseName, Timeline, Objectives, importedAt
 */
let _courseSchema;
async function getCourseSchema() {
  if (_courseSchema) return _courseSchema;
  const Joi = await getJoi();
  _courseSchema = Joi.object({
    CourseID: Joi.string()
      .pattern(/^[A-Z]{2,4}\s?\d{3,4}$/)
      .max(20)
      .required()
      .messages({
        "string.pattern.base":
          "CourseID must be 2-4 letters followed by 3-4 digits (e.g., PHYT 5210)",
        "any.required": "CourseID is required",
      }),

    CourseName: Joi.string()
      .min(3)
      .max(200)
      .required()
      .messages({
        "string.min": "CourseName must be at least 3 characters",
        "string.max": "CourseName cannot exceed 200 characters",
        "any.required": "CourseName is required",
      }),

    Timeline: Joi.string()
      .valid("Semester I", "Semester II", "Summer")
      .optional()
      .messages({
        "any.only": "Timeline must be one of: Semester I, Semester II, Summer",
      }),

    Objectives: Joi.alternatives()
      .try(
        Joi.object().pattern(
          Joi.string(),
          Joi.object({
            Description: Joi.string().max(2000).optional().allow(""),
            CAPTEStandards: Joi.array().items(Joi.string().max(50)).optional(),
            BloomsLevel: Joi.string().max(50).optional().allow(""),
          })
        ),
        Joi.array().items(
          Joi.object({
            Description: Joi.string().max(2000).optional().allow(""),
            CAPTEStandards: Joi.array().items(Joi.string().max(50)).optional(),
            BloomsLevel: Joi.string().max(50).optional().allow(""),
          })
        )
      )
      .optional(),

    importedAt: Joi.any().optional(),
  });
  return _courseSchema;
}

/**
 * Objective validation schema
 * Objectives live as a map inside Courses_Objectives documents.
 */
let _objectiveSchema;
async function getObjectiveSchema() {
  if (_objectiveSchema) return _objectiveSchema;
  const Joi = await getJoi();
  _objectiveSchema = Joi.object({
    Description: Joi.string()
      .min(10)
      .max(2000)
      .required()
      .messages({
        "string.min": "Description must be at least 10 characters",
        "string.max": "Description cannot exceed 2000 characters",
        "any.required": "Description is required",
      }),

    CAPTEStandards: Joi.array()
      .items(Joi.string().max(50))
      .max(50)
      .optional(),

    BloomsLevel: Joi.string()
      .max(50)
      .optional()
      .allow(""),

    course_id: Joi.string()
      .pattern(/^[a-zA-Z0-9_-]{1,1500}$/)
      .optional()
      .messages({
        "string.pattern.base": "course_id must be a valid Firestore document ID",
      }),
  });
  return _objectiveSchema;
}

/**
 * Standard validation schema
 * Fields match Firestore Capte_Standards collection:
 *   objective_code, objective_text, year, updated_at, updated_by
 */
let _standardSchema;
async function getStandardSchema() {
  if (_standardSchema) return _standardSchema;
  const Joi = await getJoi();
  _standardSchema = Joi.object({
    objective_code: Joi.string()
      .min(1)
      .max(50)
      .required()
      .messages({
        "string.min": "objective_code must be at least 1 character",
        "string.max": "objective_code cannot exceed 50 characters",
        "any.required": "objective_code is required",
      }),

    objective_text: Joi.string()
      .min(10)
      .max(2000)
      .required()
      .messages({
        "string.min": "objective_text must be at least 10 characters",
        "string.max": "objective_text cannot exceed 2000 characters",
        "any.required": "objective_text is required",
      }),

    year: Joi.number()
      .integer()
      .min(2000)
      .max(2100)
      .required()
      .messages({
        "number.base": "year must be a number",
        "number.integer": "year must be an integer",
        "number.min": "year must be 2000 or later",
        "number.max": "year cannot exceed 2100",
        "any.required": "year is required",
      }),

    updated_at: Joi.any().optional(),
    updated_by: Joi.string().max(200).optional().allow(""),
    linked_courses: Joi.array().items(Joi.string().max(100)).optional(),
    linked_objectives: Joi.array().items(Joi.string().max(100)).optional(),
    category: Joi.string().max(100).optional().allow(""),
  });
  return _standardSchema;
}

/**
 * Role assignment validation schema
 */
let _roleAssignmentSchema;
async function getRoleAssignmentSchema() {
  if (_roleAssignmentSchema) return _roleAssignmentSchema;
  const Joi = await getJoi();
  _roleAssignmentSchema = Joi.object({
    uid: Joi.string()
      .required()
      .pattern(/^[a-zA-Z0-9]{1,128}$/)
      .messages({
        "string.pattern.base": "Invalid user ID format",
        "any.required": "User ID is required",
      }),

    role: Joi.string()
      .valid("admin", "editor", "viewer")
      .required()
      .messages({
        "any.only": "Role must be one of: admin, editor, viewer",
        "any.required": "Role is required",
      }),
  });
  return _roleAssignmentSchema;
}

/**
 * Role update validation schema (for PUT /users/:uid/role)
 * UID comes from URL params, only role in body
 */
let _roleUpdateSchema;
async function getRoleUpdateSchema() {
  if (_roleUpdateSchema) return _roleUpdateSchema;
  const Joi = await getJoi();
  _roleUpdateSchema = Joi.object({
    role: Joi.string()
      .valid("admin", "editor", "viewer")
      .required()
      .messages({
        "any.only": "Role must be one of: admin, editor, viewer",
        "any.required": "Role is required",
      }),
  });
  return _roleUpdateSchema;
}

// ============================================================================
// NAMED EXPORTS – used by index.js via dynamic import
// ============================================================================

export {
  getCourseSchema as courseSchema,
  getObjectiveSchema as objectiveSchema,
  getStandardSchema as standardSchema,
  getRoleAssignmentSchema as roleAssignmentSchema,
  getRoleUpdateSchema as roleUpdateSchema,
};

// ============================================================================
// VALIDATION MIDDLEWARE
// ============================================================================

/**
 * Generic validation middleware factory
 *
 * Accepts either a Joi schema directly OR an async getter function.
 * index.js passes the getter name as a string and resolves it itself,
 * so by the time this runs the schema is already resolved.
 *
 * @param {Joi.Schema} schema - Joi schema to validate against
 * @returns {Function} Express middleware function
 */
export function validateRequest(schema) {
  return (req, res, next) => {
    const { error, value } = schema.validate(req.body, {
      abortEarly: false, // Return all errors, not just first
      stripUnknown: true, // Remove fields not in schema (security)
      convert: true, // Type coercion (string "1" -> number 1)
    });

    if (error) {
      const details = error.details.map((detail) => ({
        field: detail.path.join("."),
        message: detail.message,
        type: detail.type,
      }));

      return res.status(400).json({
        error: "Validation Error",
        message: "Request validation failed",
        details,
      });
    }

    // Replace req.body with sanitized/validated data
    req.body = value;
    next();
  };
}

// ============================================================================
// FIRESTORE ID HELPERS
// ============================================================================

/**
 * Validate that a string is a valid Firestore document ID
 */
export function isValidFirestoreId(id) {
  if (typeof id !== "string") return false;
  if (id.length === 0 || id.length > 1500) return false;
  if (id.includes("/")) return false;
  if (/^\.+$/.test(id)) return false;
  if (id.startsWith("__")) return false;
  return true;
}

/**
 * Validate array of Firestore document IDs
 */
export function validateFirestoreIds(ids) {
  if (!Array.isArray(ids)) return [];
  return ids.filter((id) => isValidFirestoreId(id));
}
