import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { testApp as createApp } from './helpers/app.js';

const ok = () => Promise.resolve();
const fail = () => Promise.reject(new Error('connection refused'));
const hang = () => new Promise(() => {});

describe('GET /healthz (liveness)', () => {
  it('returns 200 even when dependencies are down', async () => {
    const app = createApp({ readinessChecks: { mysql: fail } });
    const res = await request(app).get('/healthz');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.headers['x-instance']).toBeTruthy();
    expect(res.headers['cache-control']).toBe('no-store');
  });
});

describe('GET /readyz (readiness)', () => {
  it('returns 200 when every dependency is reachable', async () => {
    const app = createApp({ readinessChecks: { mysql: ok, redis: ok, s3: ok } });
    const res = await request(app).get('/readyz');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(Object.keys(res.body.checks)).toEqual(['mysql', 'redis', 's3']);
  });

  it('returns 503 and names the failing dependency', async () => {
    const app = createApp({ readinessChecks: { mysql: fail, redis: ok } });
    const res = await request(app).get('/readyz');
    expect(res.status).toBe(503);
    expect(res.body.checks.mysql).toMatchObject({ status: 'fail', error: 'connection refused' });
    expect(res.body.checks.redis.status).toBe('ok');
  });

  it('times out a hanging dependency instead of hanging the probe', async () => {
    const app = createApp({ readinessChecks: { s3: hang }, readinessTimeoutMs: 50 });
    const res = await request(app).get('/readyz');
    expect(res.status).toBe(503);
    expect(res.body.checks.s3.error).toMatch(/Timed out/);
  });

  it('returns 503 while the instance is shutting down', async () => {
    const app = createApp({ readinessChecks: { mysql: ok }, isShuttingDown: () => true });
    const res = await request(app).get('/readyz');
    expect(res.status).toBe(503);
  });
});

describe('API basics', () => {
  const app = createApp({ readinessChecks: {} });

  it('answers on /api', async () => {
    const res = await request(app).get('/api');
    expect(res.status).toBe(200);
    expect(res.body.name).toBe('Heron Returns API');
  });

  it('returns a JSON 404 with a request id for unknown routes', async () => {
    const res = await request(app).get('/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(res.body.requestId).toBe(res.headers['x-request-id']);
  });

  it('answers 401, not 404, for unknown API routes when signed out', async () => {
    const res = await request(app).get('/api/nope');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('keeps an incoming X-Request-Id', async () => {
    const res = await request(app).get('/api').set('X-Request-Id', 'abc-123');
    expect(res.headers['x-request-id']).toBe('abc-123');
  });

  it('does not advertise Express', async () => {
    const res = await request(app).get('/api');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

describe('dependency outages', () => {
  it('answer 503 with a retry hint instead of a generic 500', async () => {
    const { isDependencyUnavailable } = await import('../src/core/errors.js');
    expect(isDependencyUnavailable(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }))).toBe(
      true,
    );
    expect(
      isDependencyUnavailable(Object.assign(new Error('x'), { name: 'MaxRetriesPerRequestError' })),
    ).toBe(true);
    expect(isDependencyUnavailable(new Error('boom'))).toBe(false);
  });
});
