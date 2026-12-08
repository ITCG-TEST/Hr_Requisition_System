/**
 * Request limits (P1, D-048): protect the server from runaway scripts and floods.
 *
 * Counted per signed-in person (their sign-in token, hashed; never kept as it is), so
 * colleagues behind the company's one internet address do not block each other; requests
 * without sign-in are counted per address. Too many: 429 with Retry-After.
 *   - every API request:    RATE_LIMIT_PER_MINUTE (default 300) a minute
 *   - uploads (resume, import file): RATE_LIMIT_UPLOADS_PER_10_MIN (default 30) per 10 minutes
 * Counts live in memory: with several servers each counts on its own.
 */
import { createHash } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';

export interface RateLimits {
  perMinute: number;
  uploadsPer10Min: number;
}
export const DEFAULT_RATE_LIMITS: RateLimits = { perMinute: 300, uploadsPer10Min: 30 };

/** Who is counted: the signed-in person, or the address. */
export function limitKey(req: Request) {
  const who = req.get('authorization') ?? req.get('x-dev-user');
  return who
    ? `u:${createHash('sha256').update(who).digest('hex').slice(0, 32)}`
    : `ip:${ipKeyGenerator(req.ip ?? '')}`;
}

function limiter(windowMs: number, limit: number, message: string): RequestHandler {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: limitKey,
    handler: (req, res) => {
      req.log?.warn({ key: limitKey(req).slice(0, 8) }, 'Too many requests');
      res.status(429).json({
        error: { code: 'TOO_MANY_REQUESTS', message, requestId: String(req.id) },
      });
    },
  });
}

export function rateLimits(limits: RateLimits) {
  return {
    all: limiter(
      60_000,
      limits.perMinute,
      'Too many requests. Please wait a minute and try again.',
    ),
    uploads: limiter(
      10 * 60_000,
      limits.uploadsPer10Min,
      'Too many uploads. Please wait a few minutes and try again.',
    ),
  };
}
