import {
  customerCreateSchema,
  customerUpdateSchema,
  idParamSchema,
  listQuerySchema,
  type Address,
  type CustomerDto,
} from '@heron/shared';
import { Router } from 'express';
import type { Knex } from 'knex';
import { authOf, requirePermission } from '../../core/auth/middleware.js';
import { userActor } from '../../core/auth/types.js';
import { decryptJson, encryptJson } from '../../core/crypto.js';
import { conflict, notFound } from '../../core/errors.js';
import { likeContains, paginate } from '../../core/pagination.js';
import { iso, isDuplicateKey, isoRequired, scoped } from '../../core/tenancy.js';
import { parse } from '../../core/validate.js';
import { diff, recordAudit, REDACTED } from '../audit/audit.js';

type CustomerRow = {
  id: number;
  name: string;
  email: string;
  timezone: string;
  has_address: string | null;
  address_updated_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

const toDto = (r: CustomerRow): CustomerDto => ({
  id: Number(r.id),
  name: r.name,
  email: r.email,
  timezone: r.timezone,
  hasAddress: r.has_address != null,
  addressUpdatedAt: iso(r.address_updated_at),
  createdAt: isoRequired(r.created_at),
  updatedAt: isoRequired(r.updated_at),
});

/** AAD binds a ciphertext to its organisation: copied into another org's row, it won't decrypt. */
const addressAad = (orgId: number) => `customer-address:org:${orgId}`;

function selectColumns(query: Knex.QueryBuilder) {
  return query.select(
    'id',
    'name',
    'email',
    'timezone',
    'address_updated_at',
    'created_at',
    'updated_at',
    query.client.raw('IF(address_enc IS NULL, NULL, 1) as has_address'),
  );
}

export function customersRouter(deps: { db: Knex; addressKey: Buffer }) {
  const { db, addressKey } = deps;
  const router = Router();

  router.get('/', requirePermission('customers:manage'), async (req, res) => {
    const { orgId } = authOf(req);
    const q = parse(listQuerySchema, req.query);
    const query = selectColumns(scoped(db, 'customers', orgId))
      .orderBy('name')
      .orderBy('id');
    if (q.search) {
      const term = likeContains(q.search);
      query.where((w) => w.whereILike('name', term).orWhereILike('email', term));
    }
    res.json(await paginate<CustomerRow, CustomerDto>(query, { ...q, map: toDto }));
  });

  router.get('/:id', requirePermission('customers:manage'), async (req, res) => {
    const { orgId } = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    const row = await selectColumns(scoped(db, 'customers', orgId).where({ id })).first();
    if (!row) throw notFound('Customer not found');
    res.json(toDto(row));
  });

  router.post('/', requirePermission('customers:manage'), async (req, res) => {
    const auth = authOf(req);
    const input = parse(customerCreateSchema, req.body);
    try {
      const row = await db.transaction(async (trx) => {
        const [id] = await trx('customers').insert({
          org_id: auth.orgId,
          name: input.name,
          email: input.email,
          timezone: input.timezone,
          address_enc: input.address
            ? encryptJson(addressKey, input.address, addressAad(auth.orgId))
            : null,
          address_updated_at: input.address ? trx.fn.now(3) : null,
        });
        await recordAudit(trx, {
          orgId: auth.orgId,
          actor: userActor(auth),
          entityType: 'customer',
          entityId: Number(id),
          action: 'created',
          changes: {
            name: input.name,
            email: input.email,
            timezone: input.timezone,
            address: input.address ? REDACTED : null,
          },
        });
        return selectColumns(scoped(trx, 'customers', auth.orgId).where({ id })).first();
      });
      res.status(201).json(toDto(row));
    } catch (err) {
      if (isDuplicateKey(err))
        throw conflict('EMAIL_TAKEN', 'A customer with this email already exists');
      throw err;
    }
  });

  router.patch('/:id', requirePermission('customers:manage'), async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    const input = parse(customerUpdateSchema, req.body);
    try {
      const row = await db.transaction(async (trx) => {
        const before = await scoped(trx, 'customers', auth.orgId)
          .where({ id })
          .forUpdate()
          .first('name', 'email', 'timezone', 'address_enc');
        if (!before) throw notFound('Customer not found');

        const patch: Record<string, unknown> = {};
        if (input.name !== undefined) patch.name = input.name;
        if (input.email !== undefined) patch.email = input.email;
        if (input.timezone !== undefined) patch.timezone = input.timezone;
        const changes: Record<string, unknown> = diff(before, patch);

        if (input.address !== undefined) {
          patch.address_enc = input.address
            ? encryptJson(addressKey, input.address, addressAad(auth.orgId))
            : null;
          patch.address_updated_at = trx.fn.now(3);
          changes.address = {
            from: before.address_enc ? REDACTED : null,
            to: input.address ? REDACTED : null,
          };
        }

        await trx('customers')
          .where({ id, org_id: auth.orgId })
          .update({ ...patch, updated_at: trx.fn.now(3) });
        if (Object.keys(changes).length) {
          await recordAudit(trx, {
            orgId: auth.orgId,
            actor: userActor(auth),
            entityType: 'customer',
            entityId: id,
            action: input.address !== undefined ? 'address_changed' : 'updated',
            changes,
          });
        }
        return selectColumns(scoped(trx, 'customers', auth.orgId).where({ id })).first();
      });
      res.json(toDto(row));
    } catch (err) {
      if (isDuplicateKey(err))
        throw conflict('EMAIL_TAKEN', 'A customer with this email already exists');
      throw err;
    }
  });

  /** Admins only, e.g. to book a collection. Every view is recorded in the audit log. */
  router.get('/:id/address', requirePermission('customers:viewAddress'), async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    const row = await scoped(db, 'customers', auth.orgId).where({ id }).first('address_enc');
    if (!row) throw notFound('Customer not found');
    if (!row.address_enc) throw notFound('No address saved for this customer');
    const address = decryptJson<Address>(addressKey, row.address_enc, addressAad(auth.orgId));
    await recordAudit(db, {
      orgId: auth.orgId,
      actor: userActor(auth),
      entityType: 'customer',
      entityId: id,
      action: 'address_viewed',
    });
    res.set('Cache-Control', 'no-store').json({ address });
  });

  return router;
}
