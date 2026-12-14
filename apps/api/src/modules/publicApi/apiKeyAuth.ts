import type { ApiKeyScope } from '@heron/shared';
import type { Request, RequestHandler } from 'express';
import type { Knex } from 'knex';
import { RateLimiterRes, type RateLimiterAbstract } from 'rate-limiter-flexible';
import type { Actor } from '../../core/auth/types.js';
import { HttpError } from '../../core/errors.js';
import { logger } from '../../core/logger.js';
import { findActiveKey, type ApiKeyContext } from '../apiKeys/apiKeys.service.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      apiKey?: ApiKeyContext;
    }
  }
}

/** Makes a limiter allowing `points` requests a minute; one is made per distinct limit. */
export type LimiterFactory = (pointsPerMinute: number) => RateLimiterAbstract;

const unauthenticated = () =>
  new HttpError(401, 'UNAUTHENTICATED', 'Send a valid API key: Authorization: Bearer hr_live_…');

/** last_used_at is written at most once a minute per key, not on every request. */
const LAST_USED_EVERY_MS = 60_000;

/**
 * Public API authentication: a Bearer API key, never a cookie (so no CSRF to worry about).
 * Revoked or unknown keys get 401. Each key then has its own requests-per-minute budget,
 * shared by every API container through Redis; past it, 429 with Retry-After.
 */
export function apiKeyAuth(db: Knex, limiterFor: LimiterFactory): RequestHandler {
  const limiters = new Map<number, RateLimiterAbstract>();
  const lastUsedWritten = new Map<number, number>();

  return async (req, res, next) => {
    const header = req.get('authorization') ?? '';
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    if (!match) throw unauthenticated();
    const key = await findActiveKey(db, match[1]!);
    if (!key) throw unauthenticated();

    let limiter = limiters.get(key.rateLimitPerMin);
    if (!limiter) {
      limiter = limiterFor(key.rateLimitPerMin);
      limiters.set(key.rateLimitPerMin, limiter);
    }
    res.set('X-RateLimit-Limit', String(key.rateLimitPerMin));
    try {
      const r = await limiter.consume(String(key.apiKeyId));
      res.set('X-RateLimit-Remaining', String(r.remainingPoints));
      res.set('X-RateLimit-Reset', String(Math.ceil(r.msBeforeNext / 1000)));
    } catch (err) {
      if (!(err instanceof RateLimiterRes)) throw err; // Redis down: a 503 from the handler
      const retryAfter = Math.max(1, Math.ceil(err.msBeforeNext / 1000));
      res.set('Retry-After', String(retryAfter));
      res.set('X-RateLimit-Remaining', '0');
      res.set('X-RateLimit-Reset', String(retryAfter));
      throw new HttpError(
        429,
        'RATE_LIMITED',
        `This key may make ${key.rateLimitPerMin} requests a minute. Try again in ${retryAfter} s.`,
      );
    }

    const now = Date.now();
    if ((lastUsedWritten.get(key.apiKeyId) ?? 0) < now - LAST_USED_EVERY_MS) {
      lastUsedWritten.set(key.apiKeyId, now);
      db('api_keys')
        .where({ id: key.apiKeyId })
        .update({ last_used_at: db.fn.now(3) })
        .catch((err) => logger.warn({ err }, 'Could not record API key use'));
    }
    req.apiKey = key;
    next();
  };
}

/** Writing needs a read-write key. */
export function requireScope(scope: ApiKeyScope): RequestHandler {
  return (req, _res, next) => {
    if (scope === 'read_write' && req.apiKey?.scope !== 'read_write') {
      throw new HttpError(
        403,
        'INSUFFICIENT_SCOPE',
        'This API key is read-only. Use a read-write key to make changes.',
      );
    }
    next();
  };
}

export function keyOf(req: Request): ApiKeyContext {
  if (!req.apiKey) throw unauthenticated();
  return req.apiKey;
}

export const keyActor = (key: ApiKeyContext): Actor => ({
  type: 'api_key',
  apiKeyId: key.apiKeyId,
});
