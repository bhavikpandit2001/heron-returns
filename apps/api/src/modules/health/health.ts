import { HeadBucketCommand, type S3Client } from '@aws-sdk/client-s3';
import type { HealthResponse, ReadinessResponse } from '@heron/shared';
import { Router } from 'express';
import type { Redis } from 'ioredis';
import type { Knex } from 'knex';
import { INSTANCE_ID } from '../../core/logger.js';

/** A readiness check resolves when the dependency is usable and throws when it isn't. */
export type ReadinessCheck = () => Promise<unknown>;
export type ReadinessChecks = Record<string, ReadinessCheck>;

export function dependencyChecks(deps: {
  db: Knex;
  redis: Redis;
  s3: S3Client;
  bucket: string;
}): ReadinessChecks {
  return {
    mysql: () => deps.db.raw('SELECT 1'),
    redis: async () => {
      const pong = await deps.redis.ping();
      if (pong !== 'PONG') throw new Error(`Unexpected reply: ${pong}`);
    },
    s3: () => deps.s3.send(new HeadBucketCommand({ Bucket: deps.bucket })),
  };
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms} ms`)), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

export async function runChecks(checks: ReadinessChecks, timeoutMs: number) {
  const entries = await Promise.all(
    Object.entries(checks).map(async ([name, check]) => {
      const started = performance.now();
      try {
        await withTimeout(check(), timeoutMs);
        return [
          name,
          { status: 'ok' as const, latencyMs: Math.round(performance.now() - started) },
        ];
      } catch (err) {
        return [
          name,
          {
            status: 'fail' as const,
            latencyMs: Math.round(performance.now() - started),
            error: err instanceof Error ? err.message : String(err),
          },
        ];
      }
    }),
  );
  const results = Object.fromEntries(entries) as ReadinessResponse['checks'];
  const ok = Object.values(results).every((r) => r.status === 'ok');
  return { ok, results };
}

export function healthRouter(opts: {
  checks: ReadinessChecks;
  timeoutMs: number;
  isShuttingDown: () => boolean;
}) {
  const router = Router();

  // Liveness: the process is up and the event loop responds. No dependency checks,
  // so a database outage doesn't make the load balancer restart every container.
  router.get('/healthz', (_req, res) => {
    const body: HealthResponse = {
      status: 'ok',
      instance: INSTANCE_ID,
      uptimeSeconds: Math.round(process.uptime()),
    };
    res.set('Cache-Control', 'no-store').json(body);
  });

  // Readiness: can this instance serve traffic right now?
  router.get('/readyz', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    if (opts.isShuttingDown()) {
      const body: ReadinessResponse = { status: 'fail', instance: INSTANCE_ID, checks: {} };
      res.status(503).json(body);
      return;
    }
    const { ok, results } = await runChecks(opts.checks, opts.timeoutMs);
    const body: ReadinessResponse = {
      status: ok ? 'ok' : 'fail',
      instance: INSTANCE_ID,
      checks: results,
    };
    res.status(ok ? 200 : 503).json(body);
  });

  return router;
}
