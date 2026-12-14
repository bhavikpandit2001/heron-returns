import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Role } from '@heron/shared';
import { createAdapter } from '@socket.io/redis-adapter';
import type { RequestHandler } from 'express';
import type { Redis } from 'ioredis';
import type { Knex } from 'knex';
import { Server } from 'socket.io';
import { logger } from '../../core/logger.js';
import { visibleReturns } from '../returns/returns.repo.js';
import { HEARTBEAT_MS, type PresenceStore } from './presence.js';
import { rooms } from './notify.js';

interface SocketUser {
  userId: number;
  orgId: number;
  role: Role;
  name: string;
}

type Ack = (reply: { ok: true } | { ok: false; error: string }) => void;

/**
 * Browsers send an Origin header on websocket handshakes but no CORS preflight, so check it
 * here: only pages served from this site may connect with the user's cookie.
 */
function sameSite(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // not a browser
  try {
    const host = (req.headers['x-forwarded-host'] as string | undefined) ?? req.headers.host ?? '';
    return new URL(origin).hostname === host.split(':')[0];
  } catch {
    return false;
  }
}

/**
 * Socket.IO on the API's HTTP server. Websocket transport only, so no sticky sessions are
 * needed behind the load balancer; the Redis adapter delivers every emit to the clients of
 * all API containers.
 */
export function attachRealtime(
  server: HttpServer,
  deps: {
    db: Knex;
    session: RequestHandler;
    presence: PresenceStore;
    /** Redis connections for the adapter; without them events stay in this process. */
    pub?: Redis;
    sub?: Redis;
  },
) {
  const { db, presence } = deps;
  const io = new Server(server, {
    serveClient: false,
    transports: ['websocket'],
    allowRequest: (req, callback) => callback(null, sameSite(req)),
    ...(deps.pub && deps.sub ? { adapter: createAdapter(deps.pub, deps.sub) } : {}),
  });

  // The same session cookie as the HTTP API.
  io.engine.use(deps.session);
  io.use(async (socket, next) => {
    try {
      const req = socket.request as IncomingMessage & { session?: { userId?: number } };
      const userId = req.session?.userId;
      const user = userId
        ? await db('users')
            .where({ id: userId, is_active: true })
            .first('id', 'org_id', 'role', 'name')
        : undefined;
      if (!user) return next(new Error('UNAUTHENTICATED'));
      socket.data.user = {
        userId: Number(user.id),
        orgId: Number(user.org_id),
        role: user.role,
        name: user.name,
      } satisfies SocketUser;
      next();
    } catch (err) {
      logger.warn({ err }, 'Socket sign-in failed');
      next(new Error('UNAVAILABLE'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user as SocketUser;
    void socket.join([
      rooms.org(user.orgId),
      user.role === 'warehouse' ? rooms.warehouse(user.orgId) : rooms.staff(user.orgId),
    ]);

    const viewing = new Set<number>();
    const publish = async (returnId: number) => {
      io.to(rooms.return(returnId)).emit('presence', {
        returnId,
        viewers: await presence.list(returnId),
      });
    };
    const safely = (what: string, fn: () => Promise<void>) =>
      fn().catch((err) => logger.warn({ err, what }, 'Presence update failed'));

    socket.on('return:view', (payload: { returnId?: unknown }, ack?: Ack) =>
      safely('view', async () => {
        const returnId = Number(payload?.returnId);
        if (!Number.isInteger(returnId) || returnId <= 0) {
          return ack?.({ ok: false, error: 'BAD_REQUEST' });
        }
        // The same visibility as GET /returns/:id: other organisations and, for Warehouse
        // users, returns not yet approved are "not found".
        const visible = await visibleReturns(db, user.orgId, user.role)
          .where('returns.id', returnId)
          .first('returns.id');
        if (!visible) return ack?.({ ok: false, error: 'NOT_FOUND' });
        await socket.join(rooms.return(returnId));
        viewing.add(returnId);
        await presence.add(returnId, socket.id, { userId: user.userId, name: user.name });
        await publish(returnId);
        ack?.({ ok: true });
      }),
    );

    socket.on('return:leave', (payload: { returnId?: unknown }) =>
      safely('leave', async () => {
        const returnId = Number(payload?.returnId);
        if (!viewing.delete(returnId)) return;
        await socket.leave(rooms.return(returnId));
        await presence.remove(returnId, socket.id);
        await publish(returnId);
      }),
    );

    const heartbeat = setInterval(() => {
      for (const returnId of viewing) {
        void safely('heartbeat', () =>
          presence.add(returnId, socket.id, { userId: user.userId, name: user.name }),
        );
      }
    }, HEARTBEAT_MS);

    socket.on('disconnect', () => {
      clearInterval(heartbeat);
      for (const returnId of viewing) {
        void safely('disconnect', async () => {
          await presence.remove(returnId, socket.id);
          await publish(returnId);
        });
      }
    });
  });

  return io;
}
