import { z } from 'zod';

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

/** Empty string means "not set" (Compose passes `VAR=` through as ""). */
const optionalUrl = z
  .string()
  .optional()
  .transform((v) => (v ? v : undefined))
  .pipe(z.url().optional());

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  PORT: z.coerce.number().int().positive().default(3000),
  /** Trust X-Forwarded-* from the load balancer. */
  TRUST_PROXY: z.coerce.number().int().min(0).default(1),

  DB_HOST: z.string().min(1),
  DB_PORT: z.coerce.number().int().positive().default(3306),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string(),
  DB_NAME: z.string().min(1),
  DB_POOL_MAX: z.coerce.number().int().positive().default(10),
  // MySQL 8.4 signs in with caching_sha2_password, which needs TLS or the server's RSA key.
  // Fetching the key over plain TCP is only safe on a trusted network (localhost, Compose).
  DB_ALLOW_PUBLIC_KEY_RETRIEVAL: bool.default(false),

  REDIS_URL: z.url(),

  S3_BUCKET: z.string().min(1),
  S3_REGION: z.string().min(1).default('eu-west-2'),
  /** Leave empty on AWS; set to the MinIO URL locally. */
  S3_ENDPOINT: optionalUrl,
  S3_FORCE_PATH_STYLE: bool.default(false),
  /** Local only: create the bucket on setup if it's missing. On AWS the bucket comes from infrastructure. */
  S3_CREATE_BUCKET: bool.default(false),
  /** Optional: on AWS prefer the instance/task role instead of static keys. */
  AWS_ACCESS_KEY_ID: z.string().optional(),
  AWS_SECRET_ACCESS_KEY: z.string().optional(),

  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().positive().default(1025),
  MAIL_FROM: z.string().min(1).default('Heron Returns <no-reply@heron.local>'),
  /** The web app's address, for links in emails. */
  APP_URL: z.url().default('http://localhost:8080'),
  /**
   * Webhook URLs may point at private or local addresses (localhost, 10.x, 192.168.x…).
   * Off in production: an Admin could otherwise make the worker call internal services.
   */
  WEBHOOK_ALLOW_PRIVATE_URLS: bool.default(false),

  /** Readiness check timeout per dependency. */
  READINESS_TIMEOUT_MS: z.coerce.number().int().positive().default(2000),

  /** Signs the session cookie. Long random string; rotate to sign everyone out. */
  SESSION_SECRET: z.string().min(32, 'Use at least 32 characters'),
  /** Idle timeout: a session ends after this long without requests. */
  SESSION_TTL_HOURS: z.coerce.number().positive().default(12),
  /** true when served over HTTPS (production). */
  COOKIE_SECURE: bool.default(false),
  /** 32 random bytes, base64. Encrypts customer addresses at rest (AES-256-GCM). */
  ADDRESS_ENCRYPTION_KEY: z
    .string()
    .transform((v) => Buffer.from(v, 'base64'))
    .refine((b) => b.length === 32, 'Must be 32 bytes, base64-encoded'),
});

export type Env = z.infer<typeof EnvSchema>;

export function parseEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return result.data;
}

/** The placeholder secrets in docker-compose.yml, fine on a laptop and nowhere else. */
const COMPOSE_DEFAULTS = {
  SESSION_SECRET: 'local-dev-session-secret-change-me-0123456789',
  ADDRESS_ENCRYPTION_KEY: 'bG9jYWwtZGV2LWFkZHJlc3Mta2V5LTMyLWJ5dGVzISE=',
};

/**
 * Settings that are fine for running the stack locally but not for real use. Logged as a
 * warning at startup when NODE_ENV=production (the Compose stack runs that way, so these
 * warn rather than refuse to start).
 */
export function productionWarnings(e: Env): string[] {
  if (e.NODE_ENV !== 'production') return [];
  const out: string[] = [];
  if (e.SESSION_SECRET === COMPOSE_DEFAULTS.SESSION_SECRET) {
    out.push('SESSION_SECRET is the placeholder from docker-compose.yml: set a random one');
  }
  if (
    e.ADDRESS_ENCRYPTION_KEY.equals(Buffer.from(COMPOSE_DEFAULTS.ADDRESS_ENCRYPTION_KEY, 'base64'))
  ) {
    out.push(
      'ADDRESS_ENCRYPTION_KEY is the placeholder from docker-compose.yml: set 32 random bytes',
    );
  }
  if (!e.COOKIE_SECURE) out.push('COOKIE_SECURE is off: turn it on when served over HTTPS');
  if (e.WEBHOOK_ALLOW_PRIVATE_URLS) {
    out.push('WEBHOOK_ALLOW_PRIVATE_URLS is on: webhooks may call internal addresses');
  }
  return out;
}

let cached: Env | undefined;

/** Parsed env, validated once. Fails fast on missing or invalid variables. */
export function env(): Env {
  cached ??= parseEnv();
  return cached;
}
