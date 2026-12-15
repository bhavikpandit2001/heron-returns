import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { APP_OPERATIONS, appOpenApiDocument } from '../src/modules/docs/appOpenapi.js';
import { DTO_SCHEMAS } from '../src/modules/docs/dtoSchemas.generated.js';
import { generateDtoSchemas } from '../src/scripts/genDtoSchemas.js';
import { testApp } from './helpers/app.js';

const src = (path: string) => fileURLToPath(new URL(`../src/${path}`, import.meta.url));

/** Each router file and where app.ts mounts it ('' = the root, outside /api). */
const ROUTERS: [file: string, mount: string][] = [
  ['modules/health/health.ts', ''],
  ['modules/auth/auth.routes.ts', '/auth'],
  ['modules/users/users.routes.ts', '/users'],
  ['modules/customers/customers.routes.ts', '/customers'],
  ['modules/products/products.routes.ts', '/products'],
  ['modules/returns/returns.routes.ts', '/returns'],
  ['modules/workflow/workflow.routes.ts', '/returns'],
  ['modules/workflow/rules.routes.ts', '/rules'],
  ['modules/apiKeys/apiKeys.routes.ts', '/api-keys'],
  ['modules/settings/settings.routes.ts', '/settings'],
  ['modules/audit/audit.routes.ts', '/audit'],
  ['modules/reports/reports.routes.ts', '/reports'],
  ['modules/exports/exports.routes.ts', '/exports'],
  ['modules/webhooks/webhooks.routes.ts', '/webhooks'],
];

/** "get /returns/{id}" for every route the code registers. */
function routesInCode(): string[] {
  const found: string[] = [];
  const pattern = /\b(?:router|api)\.(get|post|put|patch|delete)\(\s*'([^']*)'/g;
  for (const [file, mount] of ROUTERS) {
    for (const [, method, path] of readFileSync(src(file), 'utf8').matchAll(pattern)) {
      const full = (mount + (path === '/' && mount ? '' : path!)).replace(/:(\w+)/g, '{$1}');
      found.push(`${method} ${mount === '' ? `/${full}` : full}`);
    }
  }
  // The API's own root, in app.ts.
  if (/api\.get\('\/'/.test(readFileSync(src('app.ts'), 'utf8'))) found.push('get /');
  return found.sort();
}

describe('App API documentation', () => {
  it('documents every route in the code, and nothing that is not there', () => {
    const documented = APP_OPERATIONS.map((o) => `${o.method} ${o.path}`).sort();
    const inCode = routesInCode();
    expect(inCode.length).toBeGreaterThan(50);
    expect(documented).toEqual(inCode);
  });

  it('response schemas are up to date with the shared types (npm run docs:types)', () => {
    // Compared as data, so formatting doesn't matter (the Docker test image has no
    // Prettier config).
    expect(DTO_SCHEMAS).toEqual(generateDtoSchemas());
  }, 60_000);

  it('every $ref points at a schema that exists', () => {
    const doc = appOpenApiDocument() as { components: { schemas: Record<string, unknown> } };
    const refs = [...JSON.stringify(doc).matchAll(/"\$ref":"#\/components\/schemas\/([^"]+)"/g)];
    expect(refs.length).toBeGreaterThan(50);
    for (const [, name] of refs) expect(doc.components.schemas, name).toHaveProperty(name!);
  });

  it('marks who may call each operation', () => {
    const doc = appOpenApiDocument() as {
      paths: Record<string, Record<string, { description: string; security?: unknown[] }>>;
    };
    const reassign = doc.paths['/returns/{id}/reassign']!.post!;
    expect(reassign.description).toContain('Roles: Admin');
    expect(doc.paths['/returns/{id}/receive']!.post!.description).toContain('Roles: Warehouse');
    expect(doc.paths['/auth/login']!.post!.security).toEqual([]);
    expect(doc.paths['/healthz']).toHaveProperty('servers');
  });

  it('is served, and Swagger UI offers both APIs and sends the CSRF header', async () => {
    const app = testApp();
    const doc = await request(app).get('/api/openapi.json');
    expect(doc.status).toBe(200);
    expect(doc.body.info.title).toBe('Heron Returns app API');
    expect(Object.keys(doc.body.paths).length).toBeGreaterThan(40);

    const page = await request(app).get('/api/docs/');
    expect(page.status).toBe(200);
    expect(page.text).toContain('swagger-ui');
    // Over HTTP, this would break the page when it's opened by IP address.
    expect(page.headers['content-security-policy']).not.toContain('upgrade-insecure-requests');
    const init = await request(app).get('/api/docs/swagger-ui-init.js');
    expect(init.text).toContain('/api/v1/openapi.json');
    expect(init.text).toContain('/api/openapi.json');
    expect(init.text).toContain('X-Heron-Csrf');
  });
});
