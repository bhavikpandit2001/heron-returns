import { createServer } from 'node:http';
import { RateLimiterRedis } from 'rate-limiter-flexible';
import { createApp } from './app.js';
import { env, productionWarnings } from './config/env.js';
import { IoRedisSessionStore } from './core/auth/sessionStore.js';
import { createDb } from './core/db.js';
import { bullJobSink, setAppUrl, setJobSink } from './core/jobs.js';
import { logger } from './core/logger.js';
import { createRedis } from './core/redis.js';
import { createS3 } from './core/s3.js';
import { dependencyChecks } from './modules/health/health.js';
import { setBroadcaster } from './modules/realtime/notify.js';
import { presenceStore } from './modules/realtime/presence.js';
import { attachRealtime } from './modules/realtime/socketServer.js';
import { bullExtractionQueue } from './modules/returns/extractionQueue.js';
import { s3Storage } from './modules/returns/storage.js';

const config = env();
for (const warning of productionWarnings(config)) logger.warn(warning);
const db = createDb(config);
const redis = createRedis(config.REDIS_URL);
const s3 = createS3(config);
// BullMQ needs its own connection (blocking commands, no per-request retry limit).
const queueConnection = createRedis(config.REDIS_URL, { forBullMq: true });
const extractionQueue = bullExtractionQueue(queueConnection);
// Webhook deliveries and emails, queued after the change commits.
const jobs = bullJobSink(queueConnection);
setJobSink(jobs);
setAppUrl(config.APP_URL);

const sessionTtlMs = config.SESSION_TTL_HOURS * 3600 * 1000;

let shuttingDown = false;

const app = createApp({
  db,
  sessionStore: new IoRedisSessionStore(redis, 'sess:', sessionTtlMs / 1000),
  sessionSecret: config.SESSION_SECRET,
  sessionTtlMs,
  cookieSecure: config.COOKIE_SECURE,
  addressKey: config.ADDRESS_ENCRYPTION_KEY,
  // 10 attempts per email and IP address every 15 minutes, shared by all API containers.
  loginLimiter: new RateLimiterRedis({
    storeClient: redis,
    keyPrefix: 'rl:login',
    points: 10,
    duration: 15 * 60,
  }),
  // Each API key's per-minute budget, shared by every API container.
  apiKeyLimiter: (points) =>
    new RateLimiterRedis({
      storeClient: redis,
      keyPrefix: `rl:apikey:${points}`,
      points,
      duration: 60,
    }),
  readinessChecks: dependencyChecks({ db, redis, s3, bucket: config.S3_BUCKET }),
  storage: s3Storage(s3, config.S3_BUCKET),
  extractionQueue,
  readinessTimeoutMs: config.READINESS_TIMEOUT_MS,
  trustProxy: config.TRUST_PROXY,
  isShuttingDown: () => shuttingDown,
});

const server = createServer(app);
// The Socket.IO adapter needs two connections of its own (one is in subscriber mode).
const pub = createRedis(config.REDIS_URL);
const sub = createRedis(config.REDIS_URL);
const io = attachRealtime(server, {
  db,
  session: app.locals.sessionMiddleware,
  presence: presenceStore(redis),
  pub,
  sub,
});
setBroadcaster(io);
server.listen(config.PORT, () => logger.info({ port: config.PORT }, 'API listening'));

async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down');
  // /readyz now answers 503, so the load balancer stops sending new requests.
  const force = setTimeout(() => process.exit(1), 10_000).unref();
  // Closes the sockets too (clients reconnect to the other API container), then the server.
  void io.close();
  server.close(async () => {
    await extractionQueue.close().catch(() => undefined);
    await jobs.close();
    await Promise.allSettled([
      db.destroy(),
      redis.quit(),
      queueConnection.quit(),
      pub.quit(),
      sub.quit(),
    ]);
    s3.destroy();
    clearTimeout(force);
    process.exit(0);
  });
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
