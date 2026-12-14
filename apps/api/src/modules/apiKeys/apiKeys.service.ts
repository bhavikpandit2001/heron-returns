import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { ApiKeyDto, ApiKeyScope } from '@heron/shared';
import type { Knex } from 'knex';
import { iso, isoRequired } from '../../core/tenancy.js';

/**
 * Keys look like `hr_live_<prefix>_<secret>`. The prefix finds the row; only a SHA-256 of
 * the whole key is stored, so a database leak doesn't leak working keys. (A slow hash isn't
 * needed: the secret is 32 random bytes, not a password someone chose.)
 */
const KEY_PATTERN = /^hr_live_([a-z0-9]{8})_([A-Za-z0-9_-]{43})$/;

export const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');

export function generateKey() {
  const prefix = randomBytes(6)
    .toString('base64url')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '0')
    .slice(0, 8);
  const secret = randomBytes(32).toString('base64url');
  const key = `hr_live_${prefix}_${secret}`;
  return { key, prefix, hash: hashKey(key) };
}

export const previewOf = (prefix: string) => `hr_live_${prefix}_…`;

export interface ApiKeyContext {
  apiKeyId: number;
  orgId: number;
  name: string;
  scope: ApiKeyScope;
  rateLimitPerMin: number;
}

/** The key's row if the key is real and not revoked; otherwise null. */
export async function findActiveKey(db: Knex, key: string): Promise<ApiKeyContext | null> {
  const match = KEY_PATTERN.exec(key);
  if (!match) return null;
  const row = await db('api_keys')
    .where({ prefix: match[1] })
    .first('id', 'org_id', 'name', 'key_hash', 'scope', 'rate_limit_per_min', 'revoked_at');
  if (!row || row.revoked_at) return null;
  const expected = Buffer.from(row.key_hash, 'hex');
  const given = Buffer.from(hashKey(key), 'hex');
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return {
    apiKeyId: Number(row.id),
    orgId: Number(row.org_id),
    name: row.name,
    scope: row.scope,
    rateLimitPerMin: Number(row.rate_limit_per_min),
  };
}

export interface ApiKeyRow {
  id: number;
  name: string;
  prefix: string;
  scope: ApiKeyScope;
  rate_limit_per_min: number;
  created_by_user_id: number;
  created_by_name: string;
  created_at: Date | string;
  last_used_at: Date | string | null;
  revoked_at: Date | string | null;
}

export const selectKeys = (db: Knex | Knex.Transaction, orgId: number) =>
  db('api_keys')
    .join('users', 'users.id', 'api_keys.created_by_user_id')
    .where('api_keys.org_id', orgId)
    .select(
      'api_keys.id',
      'api_keys.name',
      'api_keys.prefix',
      'api_keys.scope',
      'api_keys.rate_limit_per_min',
      'api_keys.created_by_user_id',
      'users.name as created_by_name',
      'api_keys.created_at',
      'api_keys.last_used_at',
      'api_keys.revoked_at',
    );

export function toApiKeyDto(r: ApiKeyRow): ApiKeyDto {
  return {
    id: Number(r.id),
    name: r.name,
    preview: previewOf(r.prefix),
    scope: r.scope,
    rateLimitPerMin: Number(r.rate_limit_per_min),
    createdBy: { id: Number(r.created_by_user_id), name: r.created_by_name },
    createdAt: isoRequired(r.created_at),
    lastUsedAt: iso(r.last_used_at),
    revokedAt: iso(r.revoked_at),
  };
}
