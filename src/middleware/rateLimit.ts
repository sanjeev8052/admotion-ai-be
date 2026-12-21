import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from './auth.js';

interface Bucket {
  timestamps: number[];
}

export function createUserRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  message?: string;
}) {
  const buckets = new Map<string, Bucket>();

  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const key = req.auth?.userId || req.ip || 'anonymous';
    const now = Date.now();
    const cutoff = now - options.windowMs;

    const bucket = buckets.get(key) || { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);

    if (bucket.timestamps.length >= options.maxRequests) {
      const oldest = bucket.timestamps[0] || now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error:
          options.message ||
          `Too many requests. Please wait ${retryAfterSec}s before sending another message.`,
        code: 'RATE_LIMITED',
      });
      return;
    }

    bucket.timestamps.push(now);
    buckets.set(key, bucket);

    // Opportunistic cleanup to keep map bounded
    if (buckets.size > 5000) {
      for (const [k, v] of buckets.entries()) {
        if (v.timestamps.every((ts) => ts <= cutoff)) {
          buckets.delete(k);
        }
      }
    }

    next();
  };
}
