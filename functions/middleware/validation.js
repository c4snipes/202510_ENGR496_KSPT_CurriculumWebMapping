/**
 * Input Validation Middleware
 *
 * Uses Joi for declarative schema validation on API endpoints.
 */

import Joi from "joi";

/**
 * Role update validation schema (for PUT /users/:uid/role)
 */
export const roleUpdateSchema = Joi.object({
  role: Joi.string().valid("admin", "viewer").required().messages({
    "any.only": "Role must be one of: admin, viewer",
    "any.required": "Role is required",
  }),
});

/**
 * Generic validation middleware factory
 *
 * @param {Joi.Schema} schema - Joi schema to validate against
 * @returns {Function} Express middleware function
 */
export function validateRequest(schema) {
  return (req, res, next) => {
    const { error, value } = schema.validate(req.body, {
      abortEarly: false,
      stripUnknown: true,
      convert: true,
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

    req.body = value;
    next();
  };
}
