import { Redis } from 'ioredis';
import { logger } from './logger.js';

const ERROR_LOG_INTERVAL_MS = 30_000;

export function createRedis(url: string, opts: { forBullMq?: boolean } = {}): Redis {
  const redis = new Redis(url, {
    // BullMQ workers need blocking commands without a retry cap.
    maxRetriesPerRequest: opts.forBullMq ? null : 3,
    enableReadyCheck: true,
    lazyConnect: false,
  });

  // ioredis reconnects on its own. Without an error listener it prints every failed
  // attempt; log one warning per interval instead, and say when it's back.
  let lastLogged = 0;
  let down = false;
  redis.on('error', (err) => {
    down = true;
    const now = Date.now();
    if (now - lastLogged >= ERROR_LOG_INTERVAL_MS) {
      lastLogged = now;
      logger.warn({ err: err.message }, 'Redis unavailable, reconnecting');
    }
  });
  redis.on('ready', () => {
    if (down) logger.info('Redis connection restored');
    down = false;
    lastLogged = 0;
  });

  return redis;
}
