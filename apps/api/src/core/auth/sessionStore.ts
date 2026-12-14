import session from 'express-session';
import type { Redis } from 'ioredis';

/**
 * express-session store on ioredis (the client BullMQ already uses).
 * Each session is one JSON value with a TTL equal to the cookie's remaining lifetime.
 */
export class IoRedisSessionStore extends session.Store {
  constructor(
    private readonly redis: Redis,
    private readonly prefix = 'sess:',
    private readonly defaultTtlSeconds = 86_400,
  ) {
    super();
  }

  private key(sid: string) {
    return this.prefix + sid;
  }

  private ttl(sess: session.SessionData) {
    const expires = sess.cookie?.expires ? new Date(sess.cookie.expires).getTime() : undefined;
    const seconds = expires ? Math.ceil((expires - Date.now()) / 1000) : this.defaultTtlSeconds;
    return Math.max(seconds, 1);
  }

  override get(sid: string, cb: (err: unknown, sess?: session.SessionData | null) => void) {
    this.redis
      .get(this.key(sid))
      .then((raw) => cb(null, raw ? (JSON.parse(raw) as session.SessionData) : null))
      .catch(cb);
  }

  override set(sid: string, sess: session.SessionData, cb?: (err?: unknown) => void) {
    this.redis
      .set(this.key(sid), JSON.stringify(sess), 'EX', this.ttl(sess))
      .then(() => cb?.())
      .catch((err) => cb?.(err));
  }

  override touch(sid: string, sess: session.SessionData, cb?: (err?: unknown) => void) {
    this.redis
      .expire(this.key(sid), this.ttl(sess))
      .then(() => cb?.())
      .catch((err) => cb?.(err));
  }

  override destroy(sid: string, cb?: (err?: unknown) => void) {
    this.redis
      .del(this.key(sid))
      .then(() => cb?.())
      .catch((err) => cb?.(err));
  }
}
