/**
 * Input Validation Schemas and Middleware
 *
 * Uses Joi for declarative schema validation on API endpoints.
 * Validates request bodies, strips unknown fields, and provides detailed error messages.
 */

import Joi from "joi";

// ============================================================================
// VALIDATION SCHEMAS
// ============================================================================

/**
 * Course validation schema
 */
export const courseSchema = Joi.object({
  code: Joi.string()
    .pattern(/^[A-Z]{2,4}\s?\d{3,4}$/)
    .max(20)
    .required()
    .messages({
      'string.pattern.base': 'Course code must be 2-4 letters followed by 3-4 digits (e.g., PHYT 5210)',
      'any.required': 'Course code is required'
    }),

  title: Joi.string()
    .min(3)
    .max(200)
    .required()
    .messages({
      'string.min': 'Course title must be at least 3 characters',
      'string.max': 'Course title cannot exceed 200 characters',
      'any.required': 'Course title is required'
    }),

  name: Joi.string()
    .max(200)
    .optional()
    .messages({
      'string.max': 'Course name cannot exceed 200 characters'
    }),

  semester: Joi.string()
    .valid('Semester I', 'Semester II', 'Summer')
    .optional()
    .messages({
      'any.only': 'Semester must be one of: Semester I, Semester II, Summer'
    }),

  year: Joi.number()
    .integer()
    .min(1)
    .max(5)
    .optional()
    .messages({
      'number.base': 'Year must be a number',
      'number.integer': 'Year must be an integer',
      'number.min': 'Year must be at least 1',
      'number.max': 'Year cannot exceed 5'
    }),

  objectives: Joi.array()
    .items(
      Joi.string()
        .pattern(/^[a-zA-Z0-9_-]{1,1500}$/)
        .messages({
          'string.pattern.base': 'Objective IDs must be valid Firestore document IDs'
        })
    )
    .max(50)
    .optional()
    .messages({
      'array.max': 'Cannot have more than 50 objectives per course'
    }),

  linked_standards: Joi.array()
    .items(
      Joi.string()
        .max(50)
        .messages({
          'string.max': 'Standard ID cannot exceed 50 characters'
        })
    )
    .max(100)
    .optional()
    .messages({
      'array.max': 'Cannot link more than 100 standards per course'
    })
});

/**
 * Objective validation schema
 */
export const objectiveSchema = Joi.object({
  text: Joi.string()
    .min(10)
    .max(1000)
    .required()
    .messages({
      'string.min': 'Objective text must be at least 10 characters',
      'string.max': 'Objective text cannot exceed 1000 characters',
      'any.required': 'Objective text is required'
    }),

  description: Joi.string()
    .max(2000)
    .optional()
    .allow('')
    .messages({
      'string.max': 'Description cannot exceed 2000 characters'
    }),

  objective_text: Joi.string()
    .min(10)
    .max(1000)
    .optional()
    .messages({
      'string.min': 'Objective text must be at least 10 characters',
      'string.max': 'Objective text cannot exceed 1000 characters'
    }),

  course_id: Joi.string()
    .pattern(/^[a-zA-Z0-9_-]{1,1500}$/)
    .optional()
    .messages({
      'string.pattern.base': 'Course ID must be a valid Firestore document ID'
    }),

  linked_standards: Joi.array()
    .items(
      Joi.string()
        .max(50)
    )
    .max(50)
    .optional()
});

/**
 * Standard validation schema
 */
export const standardSchema = Joi.object({
  standard_id: Joi.string()
    .min(1)
    .max(50)
    .required()
    .messages({
      'string.min': 'Standard ID must be at least 1 character',
      'string.max': 'Standard ID cannot exceed 50 characters',
      'any.required': 'Standard ID is required'
    }),

  description: Joi.string()
    .min(10)
    .max(2000)
    .required()
    .messages({
      'string.min': 'Description must be at least 10 characters',
      'string.max': 'Description cannot exceed 2000 characters',
      'any.required': 'Description is required'
    }),

  accreditation_year: Joi.number()
    .integer()
    .min(2000)
    .max(2100)
    .required()
    .messages({
      'number.base': 'Accreditation year must be a number',
      'number.integer': 'Accreditation year must be an integer',
      'number.min': 'Accreditation year must be 2000 or later',
      'number.max': 'Accreditation year cannot exceed 2100',
      'any.required': 'Accreditation year is required'
    }),

  category: Joi.string()
    .max(100)
    .optional()
    .allow('')
    .messages({
      'string.max': 'Category cannot exceed 100 characters'
    })
});

/**
 * Role assignment validation schema
 */
export const roleAssignmentSchema = Joi.object({
  uid: Joi.string()
    .required()
    .pattern(/^[a-zA-Z0-9]{1,128}$/)
    .messages({
      'string.pattern.base': 'Invalid user ID format',
      'any.required': 'User ID is required'
    }),

  role: Joi.string()
    .valid('admin', 'editor', 'viewer')
    .required()
    .messages({
      'any.only': 'Role must be one of: admin, editor, viewer',
      'any.required': 'Role is required'
    })
});

/**
 * Role update validation schema (for PUT /users/:uid/role)
 * UID comes from URL params, only role in body
 */
export const roleUpdateSchema = Joi.object({
  role: Joi.string()
    .valid('admin', 'editor', 'viewer')
    .required()
    .messages({
      'any.only': 'Role must be one of: admin, editor, viewer',
      'any.required': 'Role is required'
    })
});

// ============================================================================
// VALIDATION MIDDLEWARE
// ============================================================================

/**
 * Generic validation middleware factory
 *
 * @param {Joi.Schema} schema - Joi schema to validate against
 * @returns {Function} Express middleware function
 */
export function validateRequest(schema) {
  return (req, res, next) => {
    const { error, value } = schema.validate(req.body, {
      abortEarly: false,      // Return all errors, not just first
      stripUnknown: true,     // Remove fields not in schema (security)
      convert: true           // Type coercion (string "1" -> number 1)
    });

    if (error) {
      // Format validation errors for client
      const details = error.details.map(detail => ({
        field: detail.path.join('.'),
        message: detail.message,
        type: detail.type
      }));

      return res.status(400).json({
        error: 'Validation Error',
        message: 'Request validation failed',
        details: details
      });
    }

    // Replace req.body with sanitized/validated data
    req.body = value;
    next();
  };
}

/**
 * Firestore document ID validator
 *
 * Validates that a string is a valid Firestore document ID
 * Reference: https://firebase.google.com/docs/firestore/quotas#limits
 *
 * @param {string} id - Document ID to validate
 * @returns {boolean} True if valid
 */
export function isValidFirestoreId(id) {
  if (typeof id !== 'string') return false;
  if (id.length === 0 || id.length > 1500) return false;

  // Firestore IDs cannot contain forward slashes
  if (id.includes('/')) return false;

  // Cannot be only periods
  if (/^\.+$/.test(id)) return false;

  // Cannot start with __ (reserved by Firestore)
  if (id.startsWith('__')) return false;

  return true;
}

/**
 * Validate array of Firestore document IDs
 *
 * @param {string[]} ids - Array of document IDs
 * @returns {string[]} Array of valid IDs (invalid ones filtered out)
 */
export function validateFirestoreIds(ids) {
  if (!Array.isArray(ids)) return [];

  return ids.filter(id => isValidFirestoreId(id));
}
