import { AppError } from "../utils/errors.js";

/**
 * In-memory sliding-window rate limiter.
 * Single-instance accurate; swap to Redis sorted sets when enabling G1 multi-instance scaling.
 */
export function createRateLimiter({
  windowMs,
  max,
  keyFn = (req) => req.ip || "unknown",
  message = "Too many requests. Please slow down.",
}) {
  const buckets = new Map();

  const cleanupTimer = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, timestamps] of buckets.entries()) {
      const fresh = timestamps.filter((t) => t > cutoff);
      if (fresh.length === 0) {
        buckets.delete(key);
      } else {
        buckets.set(key, fresh);
      }
    }
  }, Math.max(windowMs * 2, 30_000));
  cleanupTimer.unref?.();

  return (req, res, next) => {
    const now = Date.now();
    const cutoff = now - windowMs;
    const key = String(keyFn(req));

    const existing = buckets.get(key) || [];
    const recent = existing.filter((t) => t > cutoff);

    res.setHeader("X-RateLimit-Limit", String(max));

    if (recent.length >= max) {
      const retryAfterSec = Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000));
      res.setHeader("X-RateLimit-Remaining", "0");
      res.setHeader("Retry-After", String(retryAfterSec));
      return next(
        new AppError(429, message, "RATE_LIMITED", { retryAfterSec })
      );
    }

    recent.push(now);
    buckets.set(key, recent);
    res.setHeader("X-RateLimit-Remaining", String(max - recent.length));
    return next();
  };
}
