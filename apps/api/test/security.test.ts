import { can, PERMISSIONS, ROLES } from '@heron/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../src/core/auth/password.js';
import { decryptJson, encryptJson } from '../src/core/crypto.js';
import { testApp } from './helpers/app.js';

const key = Buffer.alloc(32, 3);
const address = { line1: '221 W 48th St', city: 'New York', postcode: '10036', country: 'US' };

describe('address encryption', () => {
  it('round-trips a value', () => {
    const enc = encryptJson(key, address, 'org:1');
    expect(decryptJson(key, enc, 'org:1')).toEqual(address);
  });

  it('never contains the clear text and differs every time', () => {
    const a = encryptJson(key, address, 'org:1');
    const b = encryptJson(key, address, 'org:1');
    expect(a).not.toContain('48th');
    expect(a).not.toEqual(b);
  });

  it('refuses a ciphertext moved to another organisation', () => {
    const enc = encryptJson(key, address, 'org:1');
    expect(() => decryptJson(key, enc, 'org:2')).toThrow();
  });

  it('refuses a tampered ciphertext', () => {
    const enc = encryptJson(key, address, 'org:1');
    const parts = enc.split('.');
    const body = Buffer.from(parts[3]!, 'base64url');
    body[0]! ^= 1;
    parts[3] = body.toString('base64url');
    expect(() => decryptJson(key, parts.join('.'), 'org:1')).toThrow();
  });

  it('refuses the wrong key', () => {
    const enc = encryptJson(key, address, 'org:1');
    expect(() => decryptJson(Buffer.alloc(32, 4), enc, 'org:1')).toThrow();
  });
});

describe('password hashing', () => {
  it('verifies the right password and rejects others', async () => {
    const hash = await hashPassword('correct-horse-battery');
    expect(hash).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect(await verifyPassword('correct-horse-battery', hash)).toBe(true);
    expect(await verifyPassword('correct-horse-batterY', hash)).toBe(false);
  });

  it('salts each hash', async () => {
    expect(await hashPassword('same-password-1')).not.toEqual(
      await hashPassword('same-password-1'),
    );
  });

  it('rejects malformed stored hashes instead of throwing', async () => {
    expect(await verifyPassword('x', 'not-a-hash')).toBe(false);
    expect(await verifyPassword('x', 'bcrypt$1$2$3$4$5')).toBe(false);
  });
});

describe('CSRF header', () => {
  const app = testApp();

  it('blocks state-changing API requests without it', async () => {
    const res = await request(app).post('/api/auth/logout');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF');
  });

  it('lets them through with it', async () => {
    const res = await request(app).post('/api/auth/logout').set('X-Heron-Csrf', '1');
    expect(res.status).toBe(204);
  });

  it('is not needed for reads', async () => {
    const res = await request(app).get('/api');
    expect(res.status).toBe(200);
  });
});

describe('sign-in input', () => {
  it('rejects a malformed email before touching the database', async () => {
    const res = await request(testApp())
      .post('/api/auth/login')
      .set('X-Heron-Csrf', '1')
      .send({ email: 'nope', password: 'x' });
    expect(res.status).toBe(400);
    expect(res.body.error.details.fields[0].field).toBe('email');
  });

  it('requires sign-in for /me', async () => {
    const res = await request(testApp()).get('/api/auth/me');
    expect(res.status).toBe(401);
  });
});

describe('permission matrix', () => {
  it('matches the brief', () => {
    expect(can('agent', 'customers:viewAddress')).toBe(false);
    expect(can('admin', 'customers:viewAddress')).toBe(true);
    expect(can('warehouse', 'customers:manage')).toBe(false);
    expect(can('warehouse', 'stock:adjust')).toBe(true);
    expect(can('agent', 'stock:adjust')).toBe(false);
    expect(can('admin', 'returns:refund')).toBe(true);
    expect(can('agent', 'returns:refund')).toBe(false);
    expect(can('warehouse', 'returns:inspect')).toBe(true);
  });

  it('gives admins everything except warehouse floor work', () => {
    const adminLacks = (Object.keys(PERMISSIONS) as (keyof typeof PERMISSIONS)[]).filter(
      (p) => !can('admin', p),
    );
    expect(adminLacks.sort()).toEqual(['returns:inspect', 'returns:receive']);
    expect(ROLES).toEqual(['agent', 'warehouse', 'admin']);
  });
});
