import { describe, expect, it } from 'vitest';
import { parseEnv, productionWarnings } from '../src/config/env.js';

const valid = {
  DB_HOST: 'mysql',
  DB_USER: 'heron',
  DB_PASSWORD: 'secret',
  DB_NAME: 'heron',
  REDIS_URL: 'redis://redis:6379',
  S3_BUCKET: 'heron-documents',
  SMTP_HOST: 'mailpit',
  SESSION_SECRET: 'x'.repeat(32),
  ADDRESS_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
};

describe('parseEnv', () => {
  it('applies defaults', () => {
    const e = parseEnv(valid);
    expect(e.PORT).toBe(3000);
    expect(e.DB_PORT).toBe(3306);
    expect(e.S3_ENDPOINT).toBeUndefined();
    expect(e.S3_FORCE_PATH_STYLE).toBe(false);
  });

  it('coerces numbers and booleans from strings', () => {
    const e = parseEnv({ ...valid, PORT: '8081', S3_FORCE_PATH_STYLE: 'true' });
    expect(e.PORT).toBe(8081);
    expect(e.S3_FORCE_PATH_STYLE).toBe(true);
  });

  it('treats an empty S3_ENDPOINT as AWS (no endpoint)', () => {
    expect(parseEnv({ ...valid, S3_ENDPOINT: '' }).S3_ENDPOINT).toBeUndefined();
  });

  it('rejects an address key that is not 32 bytes', () => {
    expect(() => parseEnv({ ...valid, ADDRESS_ENCRYPTION_KEY: 'c2hvcnQ=' })).toThrowError(
      /ADDRESS_ENCRYPTION_KEY: Must be 32 bytes/,
    );
  });

  it('fails fast and lists every missing variable', () => {
    expect(() => parseEnv({})).toThrowError(/DB_HOST[\s\S]*REDIS_URL[\s\S]*S3_BUCKET/);
  });
});

describe('productionWarnings', () => {
  it('warns about the Compose placeholders and unsafe switches, only in production', () => {
    const compose = {
      ...valid,
      SESSION_SECRET: 'local-dev-session-secret-change-me-0123456789',
      ADDRESS_ENCRYPTION_KEY: 'bG9jYWwtZGV2LWFkZHJlc3Mta2V5LTMyLWJ5dGVzISE=',
      WEBHOOK_ALLOW_PRIVATE_URLS: 'true',
    };
    expect(productionWarnings(parseEnv(compose))).toEqual([]);
    const warnings = productionWarnings(parseEnv({ ...compose, NODE_ENV: 'production' }));
    expect(warnings).toHaveLength(4);
    expect(warnings.join(' ')).toMatch(
      /SESSION_SECRET.*ADDRESS_ENCRYPTION_KEY.*COOKIE_SECURE.*WEBHOOK/,
    );
    const real = { ...valid, NODE_ENV: 'production', COOKIE_SECURE: 'true' };
    expect(productionWarnings(parseEnv(real))).toEqual([]);
  });
});
