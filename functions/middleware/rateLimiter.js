/**
 * Distributed Rate Limiting Middleware using Firestore
 *
 * This implementation uses Firestore as the backing store for rate limits,
 * ensuring rate limits work correctly across multiple Cloud Function instances.
 *
 * Unlike in-memory rate limiters (MemoryStore), this approach:
 * - Tracks limits across all function instances
 * - Survives cold starts
 * - Provides accurate rate limiting in serverless environments
 */

import { RateLimiterFirestore } from 'rate-limiter-flexible';
import admin from 'firebase-admin';

/**
 * Create a Firestore-backed rate limiter
 *
 * @param {Object} options - Rate limiter configuration
 * @param {number} options.points - Number of requests allowed
 * @param {number} options.duration - Time window in seconds
 * @param {string} options.keyPrefix - Prefix for rate limit keys
 * @param {string} options.tableName - Firestore collection name
 * @returns {RateLimiterFirestore} Rate limiter instance
 */
function createFirestoreRateLimiter({ points, duration, keyPrefix, tableName = 'rate_limits' }) {
  return new RateLimiterFirestore({
    storeClient: admin.firestore(),
    points,           // Number of requests allowed
    duration,         // Time window in seconds
    keyPrefix,        // Prefix for keys (e.g., 'api_', 'strict_')
    tableName,        // Firestore collection name
    blockDuration: 0, // Don't block, just reject (let caller handle)
  });
}

/**
 * General API rate limiter (100 requests per 15 minutes)
 * Applied to all endpoints
 */
export const apiRateLimiter = createFirestoreRateLimiter({
  points: 100,
  duration: 15 * 60, // 15 minutes in seconds
  keyPrefix: 'api_',
  tableName: 'rate_limits'
});

/**
 * Strict rate limiter for sensitive operations (10 requests per hour)
 * Applied to admin and authentication endpoints
 */
export const strictRateLimiter = createFirestoreRateLimiter({
  points: 10,
  duration: 60 * 60, // 1 hour in seconds
  keyPrefix: 'strict_',
  tableName: 'rate_limits'
});

/**
 * Express middleware factory for rate limiting
 *
 * @param {RateLimiterFirestore} rateLimiter - Rate limiter instance
 * @param {Object} options - Middleware options
 * @param {string} options.message - Error message for rate limit exceeded
 * @returns {Function} Express middleware function
 */
export function createRateLimitMiddleware(rateLimiter, { message = 'Too many requests' } = {}) {
  return async (req, res, next) => {
    try {
      // Use IP address as the key for rate limiting
      const key = req.ip || req.connection.remoteAddress || 'unknown';

      // Consume 1 point per request
      await rateLimiter.consume(key, 1);

      // Request allowed - continue to next middleware
      next();
    } catch (rejRes) {
      // Rate limit exceeded
      if (rejRes instanceof Error) {
        // Firestore error occurred
        console.error('❌ Rate limiter error:', rejRes);

        // Fail open: allow request but log error
        // This prevents rate limiter failures from breaking the API
        next();
      } else {
        // Rate limit exceeded - rejRes contains rate limit info
        const retryAfter = Math.ceil(rejRes.msBeforeNext / 1000) || 60;
        const msBeforeNext = rejRes.msBeforeNext || 60000;

        res.set('Retry-After', String(retryAfter));
        res.set('X-RateLimit-Limit', String(rateLimiter.points));
        res.set('X-RateLimit-Remaining', String(rejRes.remainingPoints));
        res.set('X-RateLimit-Reset', String(new Date(Date.now() + msBeforeNext).toISOString()));

        return res.status(429).json({
          error: 'Too Many Requests',
          message,
          retryAfter: `${retryAfter} seconds`
        });
      }
    }
  };
}

/**
 * Express middleware for general API rate limiting
 */
export const apiRateLimit = createRateLimitMiddleware(apiRateLimiter, {
  message: 'Too many requests from this IP, please try again after 15 minutes.'
});

/**
 * Express middleware for strict rate limiting (admin/auth endpoints)
 */
export const strictRateLimit = createRateLimitMiddleware(strictRateLimiter, {
  message: 'Too many authentication attempts. Please try again after 1 hour.'
});

/**
 * Clean up old rate limit records (optional maintenance function)
 *
 * Call this periodically to remove expired rate limit documents
 * Can be scheduled as a Cloud Function or run manually
 */
export async function cleanupExpiredRateLimits() {
  const db = admin.firestore();
  const now = Date.now();

  // Delete records older than 24 hours
  const cutoff = new Date(now - 24 * 60 * 60 * 1000);

  const snapshot = await db.collection('rate_limits')
    .where('expire', '<', cutoff)
    .limit(500) // Batch limit
    .get();

  if (snapshot.empty) {
    console.log('✅ No expired rate limits to clean up');
    return 0;
  }

  const batch = db.batch();
  snapshot.docs.forEach(doc => {
    batch.delete(doc.ref);
  });

  await batch.commit();
  console.log(`✅ Cleaned up ${snapshot.docs.length} expired rate limits`);

  return snapshot.docs.length;
}
