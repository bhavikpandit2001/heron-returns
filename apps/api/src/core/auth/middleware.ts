import { can, type Permission } from '@heron/shared';
import type { Request, RequestHandler } from 'express';
import type { Knex } from 'knex';
import { forbidden, HttpError } from '../errors.js';
import type { AuthContext } from './types.js';

export const unauthorized = () => new HttpError(401, 'UNAUTHENTICATED', 'Please sign in');

/**
 * Loads the signed-in user on every request, so deactivation and role changes apply at
 * once rather than at the next login. The organisation comes from this row and nowhere
 * else: never from the URL, body or query.
 */
export function requireAuth(db: Knex): RequestHandler {
  return async (req, res, next) => {
    const userId = req.session?.userId;
    if (!userId) throw unauthorized();
    const user = await db('users')
      .where({ id: userId, is_active: true })
      .first('id', 'org_id', 'role', 'name', 'email', 'timezone');
    if (!user) {
      await new Promise<void>((resolve) => req.session.destroy(() => resolve()));
      throw unauthorized();
    }
    req.auth = {
      userId: Number(user.id),
      orgId: Number(user.org_id),
      role: user.role,
      name: user.name,
      email: user.email,
      timezone: user.timezone,
    };
    // Which account answered: lets a browser tab notice that another tab signed in as
    // someone else (the session cookie is shared by all tabs).
    res.setHeader('X-Heron-User', String(user.id));
    next();
  };
}

export function requirePermission(permission: Permission): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) throw unauthorized();
    if (!can(req.auth.role, permission)) throw forbidden('You do not have access to this');
    next();
  };
}

/** The authenticated user; for handlers mounted behind requireAuth. */
export function authOf(req: Request): AuthContext {
  if (!req.auth) throw unauthorized();
  return req.auth;
}
