import type { Redis } from 'ioredis';

/**
 * Who is looking at a return, shared by every API container through Redis.
 * One hash per return: socket id → { userId, name, seenAt }. Sockets refresh `seenAt` with a
 * heartbeat; entries older than STALE_MS (e.g. from a container that crashed) are ignored and
 * cleaned up, and the whole hash expires if nobody refreshes it.
 */
export const HEARTBEAT_MS = 20_000;
const STALE_MS = 60_000;
const KEY_TTL_S = 120;

export interface Viewer {
  userId: number;
  name: string;
}

const key = (returnId: number) => `presence:return:${returnId}`;

export function presenceStore(redis: Redis, clock: () => number = Date.now) {
  return {
    async add(returnId: number, socketId: string, viewer: Viewer) {
      await redis
        .multi()
        .hset(key(returnId), socketId, JSON.stringify({ ...viewer, seenAt: clock() }))
        .expire(key(returnId), KEY_TTL_S)
        .exec();
    },

    async remove(returnId: number, socketId: string) {
      await redis.hdel(key(returnId), socketId);
    },

    /** One entry per person, however many tabs they have open. */
    async list(returnId: number): Promise<Viewer[]> {
      const entries = await redis.hgetall(key(returnId));
      const cutoff = clock() - STALE_MS;
      const people = new Map<number, Viewer>();
      const stale: string[] = [];
      for (const [socketId, raw] of Object.entries(entries)) {
        const v = JSON.parse(raw) as Viewer & { seenAt: number };
        if (v.seenAt < cutoff) stale.push(socketId);
        else people.set(v.userId, { userId: v.userId, name: v.name });
      }
      if (stale.length) await redis.hdel(key(returnId), ...stale);
      return [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
    },
  };
}

export type PresenceStore = ReturnType<typeof presenceStore>;
