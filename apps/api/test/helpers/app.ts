import session from 'express-session';
import knex from 'knex';
import { RateLimiterMemory } from 'rate-limiter-flexible';
import { createApp, type AppOptions } from '../../src/app.js';
import { recordingQueue } from '../../src/modules/returns/extractionQueue.js';
import { memoryStorage } from '../../src/modules/returns/storage.js';

/**
 * App with in-memory session store and rate limiter. Without `db`, it gets a Knex
 * instance that is never connected: fine for routes that don't touch the database.
 */
export function testApp(overrides: Partial<AppOptions> = {}) {
  return createApp({
    db: knex({ client: 'mysql2' }),
    sessionStore: new session.MemoryStore(),
    sessionSecret: 'test-secret-'.padEnd(40, 'x'),
    sessionTtlMs: 60 * 60 * 1000,
    cookieSecure: false,
    addressKey: Buffer.alloc(32, 1),
    loginLimiter: new RateLimiterMemory({ points: 5, duration: 60 }),
    readinessChecks: {},
    storage: memoryStorage(),
    extractionQueue: recordingQueue(),
    ...overrides,
  });
}
