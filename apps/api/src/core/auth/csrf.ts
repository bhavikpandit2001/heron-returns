import type { RequestHandler } from 'express';
import { HttpError } from '../errors.js';

export const CSRF_HEADER = 'x-heron-csrf';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defence for cookie-authenticated requests: every state-changing request must carry
 * a custom header. Browsers only let same-origin scripts set custom headers (cross-origin
 * would need a CORS preflight, which this API never grants), so a forged form post or
 * image tag from another site can't send it. The session cookie is also SameSite=Lax.
 */
export const requireCsrfHeader: RequestHandler = (req, _res, next) => {
  if (SAFE_METHODS.has(req.method) || req.get(CSRF_HEADER) === '1') return next();
  next(new HttpError(403, 'CSRF', 'Missing CSRF header'));
};
