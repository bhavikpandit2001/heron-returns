import { loginSchema, type MeDto } from '@heron/shared';
import { Router } from 'express';
import type { Knex } from 'knex';
import { RateLimiterRes, type RateLimiterAbstract } from 'rate-limiter-flexible';
import { authOf, requireAuth } from '../../core/auth/middleware.js';
import { DUMMY_HASH, verifyPassword } from '../../core/auth/password.js';
import { HttpError } from '../../core/errors.js';
import { parse } from '../../core/validate.js';

export const SESSION_COOKIE = 'heron.sid';

async function loadMe(db: Knex, userId: number): Promise<MeDto> {
  const row = await db('users as u')
    .join('organisations as o', 'o.id', 'u.org_id')
    .where('u.id', userId)
    .first(
      'u.id',
      'u.name',
      'u.email',
      'u.role',
      'u.timezone',
      'o.id as org_id',
      'o.name as org_name',
      'o.timezone as org_timezone',
      'o.currency as org_currency',
    );
  return {
    id: Number(row.id),
    name: row.name,
    email: row.email,
    role: row.role,
    timezone: row.timezone,
    organisation: {
      id: Number(row.org_id),
      name: row.org_name,
      timezone: row.org_timezone,
      currency: row.org_currency,
    },
  };
}

export function authRouter(deps: { db: Knex; loginLimiter: RateLimiterAbstract }) {
  const { db, loginLimiter } = deps;
  const router = Router();

  router.post('/login', async (req, res) => {
    const { email, password } = parse(loginSchema, req.body);
    // Limit guesses per account and source address.
    const limiterKey = `${req.ip}:${email}`;
    try {
      await loginLimiter.consume(limiterKey);
    } catch (err) {
      if (!(err instanceof RateLimiterRes)) throw err;
      res.set('Retry-After', String(Math.ceil(err.msBeforeNext / 1000)));
      throw new HttpError(429, 'TOO_MANY_ATTEMPTS', 'Too many sign-in attempts. Try again later.');
    }

    const user = await db('users').where({ email }).first('id', 'password_hash', 'is_active');
    // Always run a hash check so unknown emails take as long as wrong passwords.
    const ok = await verifyPassword(password, user?.password_hash ?? DUMMY_HASH);
    if (!user || !ok || !user.is_active) {
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password');
    }

    await loginLimiter.delete(limiterKey);
    // New session id on login prevents session fixation.
    await new Promise<void>((resolve, reject) =>
      req.session.regenerate((err) => (err ? reject(err) : resolve())),
    );
    req.session.userId = Number(user.id);
    await db('users')
      .where({ id: user.id })
      .update({ last_login_at: db.fn.now(3) });
    res.json(await loadMe(db, Number(user.id)));
  });

  router.post('/logout', (req, res, next) => {
    req.session.destroy((err) => {
      if (err) return next(err);
      res.clearCookie(SESSION_COOKIE, { path: '/' });
      res.status(204).end();
    });
  });

  router.get('/me', requireAuth(db), async (req, res) => {
    res.json(await loadMe(db, authOf(req).userId));
  });

  return router;
}
