import { apiKeyCreateSchema, idParamSchema, type ApiKeyCreatedDto } from '@heron/shared';
import { Router } from 'express';
import type { Knex } from 'knex';
import { authOf, requirePermission } from '../../core/auth/middleware.js';
import { userActor } from '../../core/auth/types.js';
import { conflict, notFound } from '../../core/errors.js';
import { parse } from '../../core/validate.js';
import { recordAudit } from '../audit/audit.js';
import { generateKey, selectKeys, toApiKeyDto, type ApiKeyRow } from './apiKeys.service.js';

/** Admins create and revoke their organisation's API keys. */
export function apiKeysRouter(deps: { db: Knex }) {
  const { db } = deps;
  const router = Router();
  router.use(requirePermission('apiKeys:manage'));

  router.get('/', async (req, res) => {
    const auth = authOf(req);
    const rows = (await selectKeys(db, auth.orgId)
      .orderByRaw('api_keys.revoked_at IS NOT NULL')
      .orderBy('api_keys.created_at', 'desc')) as ApiKeyRow[];
    res.json({ items: rows.map(toApiKeyDto) });
  });

  router.post('/', async (req, res) => {
    const auth = authOf(req);
    const input = parse(apiKeyCreateSchema, req.body);
    const { key, prefix, hash } = generateKey();
    const row = await db.transaction(async (trx) => {
      const [id] = await trx('api_keys').insert({
        org_id: auth.orgId,
        name: input.name,
        prefix,
        key_hash: hash,
        scope: input.scope,
        rate_limit_per_min: input.rateLimitPerMin,
        created_by_user_id: auth.userId,
      });
      await recordAudit(trx, {
        orgId: auth.orgId,
        actor: userActor(auth),
        entityType: 'api_key',
        entityId: Number(id),
        action: 'created',
        changes: { name: input.name, scope: input.scope, rateLimitPerMin: input.rateLimitPerMin },
      });
      return (await selectKeys(trx, auth.orgId).where('api_keys.id', id).first()) as ApiKeyRow;
    });
    // The only time the key leaves the server.
    const body: ApiKeyCreatedDto = { ...toApiKeyDto(row), key };
    res.status(201).set('Cache-Control', 'no-store').json(body);
  });

  /** Revoking is permanent; the key stays listed (and in the audit log) as revoked. */
  router.post('/:id/revoke', async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    const row = await db.transaction(async (trx) => {
      const current = await trx('api_keys')
        .where({ id, org_id: auth.orgId })
        .forUpdate()
        .first('name', 'revoked_at');
      if (!current) throw notFound('API key not found');
      if (current.revoked_at) throw conflict('ALREADY_REVOKED', 'This key is already revoked.');
      await trx('api_keys')
        .where({ id })
        .update({ revoked_at: trx.fn.now(3), revoked_by_user_id: auth.userId });
      await recordAudit(trx, {
        orgId: auth.orgId,
        actor: userActor(auth),
        entityType: 'api_key',
        entityId: id,
        action: 'revoked',
        changes: { name: current.name },
      });
      return (await selectKeys(trx, auth.orgId).where('api_keys.id', id).first()) as ApiKeyRow;
    });
    res.json(toApiKeyDto(row));
  });

  return router;
}
