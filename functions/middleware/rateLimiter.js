/**
 * Rate Limiting Middleware
 *
 * Uses in-memory rate limiting for Cloud Functions.
 * Resets on cold starts but protects against rapid abuse
 * within a single function instance lifetime.
 */

import { RateLimiterMemory } from "rate-limiter-flexible";

function createRateLimiter({ points, duration, keyPrefix }) {
  return new RateLimiterMemory({
    points,
    duration,
    keyPrefix,
    blockDuration: 0,
  });
}

function createRateLimitMiddleware(rateLimiter, { message = "Too many requests" } = {}) {
  return async (req, res, next) => {
    try {
      const key = req.ip || req.connection.remoteAddress || "unknown";
      await rateLimiter.consume(key, 1);
      next();
    } catch (rejRes) {
      if (rejRes instanceof Error) {
        console.error("❌ Rate limiter error:", rejRes);
        next();
      } else {
        const retryAfter = Math.ceil(rejRes.msBeforeNext / 1000) || 60;
        res.set("Retry-After", String(retryAfter));
        res.set("X-RateLimit-Limit", String(rateLimiter.points));
        res.set("X-RateLimit-Remaining", String(rejRes.remainingPoints));

        return res.status(429).json({
          error: "Too Many Requests",
          message,
          retryAfter: `${retryAfter} seconds`,
        });
      }
    }
  };
}

/** General API rate limiter (300 requests per 15 minutes) */
export const apiRateLimit = createRateLimitMiddleware(
  createRateLimiter({ points: 300, duration: 15 * 60, keyPrefix: "api_" }),
  { message: "Too many requests from this IP, please try again after 15 minutes." },
);

/** Strict rate limiter for sensitive operations (10 requests per hour) */
export const strictRateLimit = createRateLimitMiddleware(
  createRateLimiter({ points: 10, duration: 60 * 60, keyPrefix: "strict_" }),
  { message: "Too many sensitive admin operations. Please try again after 1 hour." },
);
