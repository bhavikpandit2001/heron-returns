import { randomUUID } from 'node:crypto';
import express, { type Express } from 'express';
import session from 'express-session';
import helmet from 'helmet';
import type { Knex } from 'knex';
import { pinoHttp } from 'pino-http';
import type { RateLimiterAbstract } from 'rate-limiter-flexible';
import { requireCsrfHeader } from './core/auth/csrf.js';
import { requireAuth } from './core/auth/middleware.js';
import { errorHandler, notFoundHandler } from './core/errors.js';
import { INSTANCE_ID, logger } from './core/logger.js';
import { authRouter, SESSION_COOKIE } from './modules/auth/auth.routes.js';
import { customersRouter } from './modules/customers/customers.routes.js';
import { healthRouter, type ReadinessChecks } from './modules/health/health.js';
import { apiKeysRouter } from './modules/apiKeys/apiKeys.routes.js';
import { productsRouter } from './modules/products/products.routes.js';
import type { LimiterFactory } from './modules/publicApi/apiKeyAuth.js';
import { appOpenApiDocument } from './modules/docs/appOpenapi.js';
import { publicApiRouter } from './modules/publicApi/publicApi.routes.js';
import type { ExtractionQueue } from './modules/returns/extractionQueue.js';
import { returnsRouter } from './modules/returns/returns.routes.js';
import type { DocumentStorage } from './modules/returns/storage.js';
import { usersRouter } from './modules/users/users.routes.js';
import { rulesRouter } from './modules/workflow/rules.routes.js';
import { auditRouter } from './modules/audit/audit.routes.js';
import { exportsRouter } from './modules/exports/exports.routes.js';
import { reportsRouter } from './modules/reports/reports.routes.js';
import { settingsRouter } from './modules/settings/settings.routes.js';
import { webhooksRouter } from './modules/webhooks/webhooks.routes.js';
import { workflowRouter } from './modules/workflow/workflow.routes.js';
import swaggerUi from 'swagger-ui-express';
import { RateLimiterMemory } from 'rate-limiter-flexible';

export interface AppOptions {
  db: Knex;
  sessionStore: session.Store;
  sessionSecret: string;
  sessionTtlMs: number;
  cookieSecure: boolean;
  addressKey: Buffer;
  loginLimiter: RateLimiterAbstract;
  readinessChecks: ReadinessChecks;
  storage: DocumentStorage;
  extractionQueue: ExtractionQueue;
  readinessTimeoutMs?: number;
  trustProxy?: number;
  isShuttingDown?: () => boolean;
  /** The clock for return-window and refund-deadline maths; tests move it. */
  now?: () => Date;
  /** Per-API-key rate limiters (Redis-backed in the server, shared by all containers). */
  apiKeyLimiter?: LimiterFactory;
}

const SWAGGER_URLS = [
  { url: '/api/v1/openapi.json', name: 'Public API (API keys)' },
  { url: '/api/openapi.json', name: 'App API (signed in)' },
];

export function createApp(opts: AppOptions): Express {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', opts.trustProxy ?? 1);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          // Over plain HTTP this would send the Swagger page's own files to https:// when it
          // is opened by IP address (browsers only exempt localhost).
          upgradeInsecureRequests: opts.cookieSecure ? [] : null,
        },
      },
    }),
  );

  // Tells which API container answered: proves the load balancer spreads requests.
  app.use((_req, res, next) => {
    res.set('X-Instance', INSTANCE_ID);
    next();
  });

  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id'];
        const id = typeof incoming === 'string' && incoming.length <= 100 ? incoming : randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      // Health probes run every few seconds; keep them out of the logs.
      autoLogging: { ignore: (req) => req.url === '/healthz' || req.url === '/readyz' },
    }),
  );

  app.use(
    healthRouter({
      checks: opts.readinessChecks,
      timeoutMs: opts.readinessTimeoutMs ?? 2000,
      isShuttingDown: opts.isShuttingDown ?? (() => false),
    }),
  );

  // The public API for partner systems: API keys only, no cookies or sessions.
  app.use(
    '/api/v1',
    publicApiRouter({
      db: opts.db,
      storage: opts.storage,
      queue: opts.extractionQueue,
      now: opts.now,
      limiterFor:
        opts.apiKeyLimiter ??
        ((points) =>
          new RateLimiterMemory({ keyPrefix: `apikey:${points}`, points, duration: 60 })),
    }),
  );
  // Documentation: Swagger UI with both APIs (a selector at the top right).
  app.get('/api/openapi.json', (_req, res) => {
    res.json(appOpenApiDocument());
  });
  app.use(
    '/api/docs',
    swaggerUi.serve,
    swaggerUi.setup(undefined, {
      customSiteTitle: 'Heron Returns API',
      explorer: true,
      swaggerOptions: {
        urls: SWAGGER_URLS,
        persistAuthorization: false,
        // The app API needs the CSRF header on changes (see core/auth/csrf.ts); the public
        // API ignores it. Runs in the browser.
        requestInterceptor: (req: { headers: Record<string, string> }) => {
          req.headers['X-Heron-Csrf'] = '1';
          return req;
        },
      },
    }),
  );

  const api = express.Router();
  api.use(express.json({ limit: '1mb' }));
  const sessionMiddleware = session({
    name: SESSION_COOKIE,
    store: opts.sessionStore,
    secret: opts.sessionSecret,
    resave: false,
    saveUninitialized: false,
    // Each request pushes the expiry forward: an idle timeout, not a fixed one.
    rolling: true,
    proxy: true,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: opts.cookieSecure,
      maxAge: opts.sessionTtlMs,
      path: '/',
    },
  });
  // Socket.IO signs people in with the same session (see attachRealtime).
  app.locals.sessionMiddleware = sessionMiddleware;
  api.use(sessionMiddleware);
  api.use(requireCsrfHeader);

  api.get('/', (_req, res) => {
    res.json({ name: 'Heron Returns API', instance: INSTANCE_ID });
  });
  api.use('/auth', authRouter({ db: opts.db, loginLimiter: opts.loginLimiter }));

  // Everything below needs a signed-in user.
  const signedIn = express.Router();
  signedIn.use(requireAuth(opts.db));
  signedIn.use('/users', usersRouter({ db: opts.db }));
  signedIn.use('/customers', customersRouter({ db: opts.db, addressKey: opts.addressKey }));
  signedIn.use('/products', productsRouter({ db: opts.db }));
  signedIn.use(
    '/returns',
    returnsRouter({
      db: opts.db,
      storage: opts.storage,
      queue: opts.extractionQueue,
      now: opts.now,
    }),
  );
  signedIn.use('/returns', workflowRouter({ db: opts.db, now: opts.now }));
  signedIn.use('/rules', rulesRouter({ db: opts.db }));
  signedIn.use('/api-keys', apiKeysRouter({ db: opts.db }));
  signedIn.use('/settings', settingsRouter({ db: opts.db }));
  signedIn.use('/audit', auditRouter({ db: opts.db }));
  signedIn.use('/reports', reportsRouter({ db: opts.db, now: opts.now }));
  signedIn.use('/exports', exportsRouter({ db: opts.db, storage: opts.storage }));
  signedIn.use('/webhooks', webhooksRouter({ db: opts.db, encryptionKey: opts.addressKey }));
  api.use(signedIn);

  app.use('/api', api);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
