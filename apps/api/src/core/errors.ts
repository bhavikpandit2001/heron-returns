import type { ErrorRequestHandler, RequestHandler } from 'express';
import { logger } from './logger.js';

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export const notFound = (message = 'Not found') => new HttpError(404, 'NOT_FOUND', message);
export const forbidden = (message = 'Forbidden') => new HttpError(403, 'FORBIDDEN', message);
export const badRequest = (message: string, details?: unknown) =>
  new HttpError(400, 'BAD_REQUEST', message, details);
export const conflict = (code: string, message: string) => new HttpError(409, code, message);

export const notFoundHandler: RequestHandler = (_req, _res, next) =>
  next(notFound('Route not found'));

const UNAVAILABLE_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENOTFOUND',
  'PROTOCOL_CONNECTION_LOST',
]);

/** MySQL or Redis can't be reached: a temporary outage, not a bug in the request. */
export function isDependencyUnavailable(err: unknown): boolean {
  const e = err as { code?: string; name?: string; message?: string } | undefined;
  if (!e) return false;
  return (
    UNAVAILABLE_CODES.has(e.code ?? '') ||
    e.name === 'MaxRetriesPerRequestError' ||
    e.name === 'KnexTimeoutError' ||
    /Connection is closed/.test(e.message ?? '')
  );
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({
      error: { code: err.code, message: err.message, details: err.details },
      requestId: req.id,
    });
    return;
  }
  if (isDependencyUnavailable(err)) {
    logger.warn({ err: (err as Error).message, requestId: req.id }, 'Dependency unavailable');
    res
      .status(503)
      .set('Retry-After', '5')
      .json({
        error: {
          code: 'UNAVAILABLE',
          message: 'The service is temporarily unavailable. Please try again in a moment.',
        },
        requestId: req.id,
      });
    return;
  }
  logger.error({ err, requestId: req.id }, 'Unhandled error');
  res.status(500).json({
    error: { code: 'INTERNAL', message: 'Something went wrong' },
    requestId: req.id,
  });
};
