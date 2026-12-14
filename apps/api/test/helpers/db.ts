import { randomBytes } from 'node:crypto';
import type { Role } from '@heron/shared';
import knex, { type Knex } from 'knex';
import request from 'supertest';
import { parseEnv } from '../../src/config/env.js';
import { hashPassword } from '../../src/core/auth/password.js';
import { knexConfig } from '../../src/core/db.js';

export const hasDb = Boolean(process.env.DB_HOST);
export const PASSWORD = 'correct-horse-battery';

export function testDb(): Knex {
  return knex(knexConfig(parseEnv()));
}

let hash: Promise<string> | undefined;

export interface TestOrg {
  orgId: number;
  slug: string;
  users: Record<Role, { id: number; email: string }>;
}

/** A fresh organisation with one user per role. Unique names keep test files independent. */
export async function createOrg(db: Knex, label = 'org'): Promise<TestOrg> {
  hash ??= hashPassword(PASSWORD);
  const slug = `${label}-${randomBytes(4).toString('hex')}`;
  const [orgId] = await db('organisations').insert({ name: `Test ${slug}`, slug });
  const users = {} as TestOrg['users'];
  for (const role of ['admin', 'agent', 'warehouse'] as Role[]) {
    const email = `${role}@${slug}.test`;
    const [id] = await db('users').insert({
      org_id: orgId,
      email,
      name: `${role} ${slug}`,
      role,
      timezone: 'Europe/London',
      password_hash: await hash,
    });
    users[role] = { id: Number(id), email };
  }
  return { orgId: Number(orgId), slug, users };
}

/** A supertest agent that is signed in and sends the CSRF header on every request. */
export async function signIn(app: Parameters<typeof request.agent>[0], email: string) {
  const agent = request.agent(app);
  const res = await agent
    .post('/api/auth/login')
    .set('X-Heron-Csrf', '1')
    .send({ email, password: PASSWORD });
  if (res.status !== 200) throw new Error(`Sign-in failed for ${email}: ${res.status} ${res.text}`);
  return {
    get: (url: string) => agent.get(url),
    post: (url: string, body?: object) => agent.post(url).set('X-Heron-Csrf', '1').send(body),
    patch: (url: string, body?: object) => agent.patch(url).set('X-Heron-Csrf', '1').send(body),
    put: (url: string, body?: object) => agent.put(url).set('X-Heron-Csrf', '1').send(body),
    raw: agent,
  };
}
