/**
 * Rate Limiting Middleware
 *
 * In-memory rate limiting for Cloud Functions.
 * Resets on cold starts but protects against rapid abuse
 * within a single function instance lifetime.
 *
 * All imports are lazy to avoid exceeding Firebase deploy's
 * 10-second timeout when the CLI inspects the module graph.
 */

// ---------------------------------------------------------------------------
// Lazy loader for rate-limiter-flexible
// ---------------------------------------------------------------------------
let _RateLimiterMemory;
async function getRateLimiterMemory() {
  if (!_RateLimiterMemory) {
    const mod = await import("rate-limiter-flexible");
    _RateLimiterMemory = mod.RateLimiterMemory;
  }
  return _RateLimiterMemory;
}

// ---------------------------------------------------------------------------
// Lazy limiter instances (created once on first request)
// ---------------------------------------------------------------------------
let _apiLimiter;
async function getApiLimiter() {
  if (_apiLimiter) return _apiLimiter;
  const RLM = await getRateLimiterMemory();
  _apiLimiter = new RLM({
    points: 100,
    duration: 15 * 60,
    keyPrefix: "api_",
    blockDuration: 0,
  });
  return _apiLimiter;
}

let _strictLimiter;
async function getStrictLimiter() {
  if (_strictLimiter) return _strictLimiter;
  const RLM = await getRateLimiterMemory();
  _strictLimiter = new RLM({
    points: 10,
    duration: 60 * 60,
    keyPrefix: "strict_",
    blockDuration: 0,
  });
  return _strictLimiter;
}

// ---------------------------------------------------------------------------
// Middleware factory
// ---------------------------------------------------------------------------
function createRateLimitMiddleware(
  getLimiter,
  { message = "Too many requests" } = {},
) {
  return async (req, res, next) => {
    try {
      const limiter = await getLimiter();
      const key = req.ip || req.connection.remoteAddress || "unknown";
      await limiter.consume(key, 1);
      next();
    } catch (rejRes) {
      if (rejRes instanceof Error) {
        console.error("Rate limiter error:", rejRes);
        next();
      } else {
        const retryAfter = Math.ceil(rejRes.msBeforeNext / 1000) || 60;
        const msBeforeNext = rejRes.msBeforeNext || 60000;

        res.set("Retry-After", String(retryAfter));
        res.set("X-RateLimit-Remaining", String(rejRes.remainingPoints));
        res.set(
          "X-RateLimit-Reset",
          new Date(Date.now() + msBeforeNext).toISOString(),
        );

        return res.status(429).json({
          error: "Too Many Requests",
          message,
          retryAfter: `${retryAfter} seconds`,
        });
      }
    }
  };
}

// ---------------------------------------------------------------------------
// Pre-built middleware (exported for use in index.js)
// ---------------------------------------------------------------------------

export const apiRateLimit = createRateLimitMiddleware(getApiLimiter, {
  message:
    "Too many requests from this IP, please try again after 15 minutes.",
});

export const strictRateLimit = createRateLimitMiddleware(getStrictLimiter, {
  message:
    "Too many authentication attempts. Please try again after 1 hour.",
});
