import {
  idParamSchema,
  listQuerySchema,
  userCreateSchema,
  userUpdateSchema,
  type UserDto,
} from '@heron/shared';
import { Router } from 'express';
import type { Knex } from 'knex';
import { authOf, requirePermission } from '../../core/auth/middleware.js';
import { hashPassword } from '../../core/auth/password.js';
import { userActor } from '../../core/auth/types.js';
import { conflict, HttpError, notFound } from '../../core/errors.js';
import { likeContains, paginate } from '../../core/pagination.js';
import { iso, isDuplicateKey, isoRequired, scoped } from '../../core/tenancy.js';
import { parse } from '../../core/validate.js';
import { diff, recordAudit } from '../audit/audit.js';

const COLUMNS = [
  'id',
  'name',
  'email',
  'role',
  'timezone',
  'is_active',
  'last_login_at',
  'created_at',
];

type UserRow = {
  id: number;
  name: string;
  email: string;
  role: UserDto['role'];
  timezone: string;
  is_active: number | boolean;
  last_login_at: Date | null;
  created_at: Date;
};

const toDto = (r: UserRow): UserDto => ({
  id: Number(r.id),
  name: r.name,
  email: r.email,
  role: r.role,
  timezone: r.timezone,
  isActive: Boolean(r.is_active),
  lastLoginAt: iso(r.last_login_at),
  createdAt: isoRequired(r.created_at),
});

export function usersRouter(deps: { db: Knex }) {
  const { db } = deps;
  const router = Router();
  router.use(requirePermission('users:manage'));

  router.get('/', async (req, res) => {
    const { orgId } = authOf(req);
    const q = parse(listQuerySchema, req.query);
    const query = scoped(db, 'users', orgId).select(COLUMNS).orderBy('name').orderBy('id');
    if (q.search) {
      const term = likeContains(q.search);
      query.where((w) => w.whereILike('name', term).orWhereILike('email', term));
    }
    res.json(await paginate<UserRow, UserDto>(query, { ...q, map: toDto }));
  });

  router.post('/', async (req, res) => {
    const auth = authOf(req);
    const input = parse(userCreateSchema, req.body);
    const password_hash = await hashPassword(input.password);
    try {
      const user = await db.transaction(async (trx) => {
        const [id] = await trx('users').insert({
          org_id: auth.orgId,
          name: input.name,
          email: input.email,
          role: input.role,
          timezone: input.timezone,
          password_hash,
        });
        await recordAudit(trx, {
          orgId: auth.orgId,
          actor: userActor(auth),
          entityType: 'user',
          entityId: Number(id),
          action: 'created',
          changes: { name: input.name, email: input.email, role: input.role },
        });
        return (await scoped(trx, 'users', auth.orgId).where({ id }).first(COLUMNS)) as UserRow;
      });
      res.status(201).json(toDto(user));
    } catch (err) {
      if (isDuplicateKey(err))
        throw conflict('EMAIL_TAKEN', 'A user with this email already exists');
      throw err;
    }
  });

  router.patch('/:id', async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    const input = parse(userUpdateSchema, req.body);

    // An admin can't lock themselves out of their own organisation.
    if (
      id === auth.userId &&
      ((input.role && input.role !== 'admin') || input.isActive === false)
    ) {
      throw new HttpError(422, 'SELF_LOCKOUT', "You can't remove your own admin access");
    }

    const updated = await db.transaction(async (trx) => {
      const before = await scoped(trx, 'users', auth.orgId)
        .where({ id })
        .forUpdate()
        .first(COLUMNS);
      if (!before) throw notFound('User not found');

      const patch: Record<string, unknown> = {};
      if (input.name !== undefined) patch.name = input.name;
      if (input.role !== undefined) patch.role = input.role;
      if (input.timezone !== undefined) patch.timezone = input.timezone;
      if (input.isActive !== undefined) patch.is_active = input.isActive;

      const changes = diff({ ...before, is_active: Boolean(before.is_active) }, patch) as Record<
        string,
        unknown
      >;
      if (input.password) {
        patch.password_hash = await hashPassword(input.password);
        changes.password = { from: '[hidden]', to: '[changed]' };
      }
      if (Object.keys(patch).length) {
        await trx('users')
          .where({ id })
          .update({ ...patch, updated_at: trx.fn.now(3) });
      }
      if (Object.keys(changes).length) {
        await recordAudit(trx, {
          orgId: auth.orgId,
          actor: userActor(auth),
          entityType: 'user',
          entityId: id,
          action: 'updated',
          changes,
        });
      }
      return (await scoped(trx, 'users', auth.orgId).where({ id }).first(COLUMNS)) as UserRow;
    });
    res.json(toDto(updated));
  });

  return router;
}
