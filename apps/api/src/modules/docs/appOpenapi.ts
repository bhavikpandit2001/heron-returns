import {
  apiKeyCreateSchema,
  approveSchema,
  auditQuerySchema,
  customerCreateSchema,
  customerUpdateSchema,
  exportCreateSchema,
  holdSchema,
  inspectSchema,
  listQuerySchema,
  loginSchema,
  orgSettingsSchema,
  PERMISSIONS,
  productCreateSchema,
  productUpdateSchema,
  reassignSchema,
  receiveSchema,
  refundSchema,
  rejectReturnSchema,
  reportQuerySchema,
  returnItemsSchema,
  returnListQuerySchema,
  returnUpdateSchema,
  ruleInputSchema,
  rulePreviewSchema,
  ruleOrderSchema,
  ruleUpdateSchema,
  stockAdjustmentSchema,
  submitSchema,
  userCreateSchema,
  userUpdateSchema,
  webhookInputSchema,
  webhookUpdateSchema,
  type Permission,
} from '@heron/shared';
import { z } from 'zod';
import { productListQuery } from '../products/products.routes.js';
import { DTO_SCHEMAS } from './dtoSchemas.generated.js';

/**
 * OpenAPI 3.1 description of the app's own API (/api, signed in with the session cookie),
 * as the web app uses it. Requests are described from the same Zod schemas that validate
 * them; responses from the shared response types (see scripts/genDtoSchemas.ts). Shown in
 * Swagger UI at /api/docs next to the public API. A test checks that every route is here.
 */

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
type Body =
  | { kind: 'json'; schema: z.ZodType; optional?: boolean }
  | { kind: 'multipart'; field: string; description: string };
type Ok =
  | { status: number; description: string; schema?: object }
  | { status: number; description: string; file: 'application/pdf' | 'text/csv' };

export interface AppOperation {
  method: Method;
  /** Relative to /api, OpenAPI style: /returns/{id}. Health checks start with `//`. */
  path: string;
  tag: string;
  summary: string;
  description?: string;
  /** Who may call it: a permission, any signed-in user, or anyone. */
  access: Permission | 'signed-in' | 'public';
  query?: z.ZodObject;
  body?: Body;
  ok: Ok;
  /** Extra error statuses besides the usual ones (400, 401, 403, 404). */
  errors?: Partial<Record<409 | 422 | 429 | 503, string>>;
}

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const page = (item: string) => ({
  type: 'object',
  required: ['items', 'page', 'pageSize', 'total'],
  properties: {
    items: { type: 'array', items: ref(item) },
    page: { type: 'integer' },
    pageSize: { type: 'integer' },
    total: { type: 'integer', description: 'Rows matching the filters, on all pages' },
  },
});
const list = (item: string | object) => ({
  type: 'object',
  required: ['items'],
  properties: { items: { type: 'array', items: typeof item === 'string' ? ref(item) : item } },
});
const json = (schema: z.ZodType, optional = false): Body => ({ kind: 'json', schema, optional });
const VERSIONED =
  'Send the `version` you last read to refuse the change if someone else changed the return meanwhile (409 `VERSION_CONFLICT`).';

const RETURN_OK = { status: 200, description: 'The return as it is now', schema: ref('ReturnDto') };
const STATE_409 = {
  409: "Not allowed in the return's current state (`INVALID_STATE`), or changed by someone else (`VERSION_CONFLICT`)",
};

export const APP_OPERATIONS: AppOperation[] = [
  // ---------- Info and health ----------
  {
    method: 'get',
    path: '/',
    tag: 'Health',
    summary: 'API name and the instance that answered',
    access: 'public',
    ok: {
      status: 200,
      description: 'Which API container answered (also in the `X-Instance` header)',
      schema: {
        type: 'object',
        properties: { name: { type: 'string' }, instance: { type: 'string' } },
      },
    },
  },
  {
    method: 'get',
    path: '//healthz',
    tag: 'Health',
    summary: 'Liveness: the process is up',
    description: 'For the load balancer. At the root, not under /api.',
    access: 'public',
    ok: { status: 200, description: 'Alive', schema: { type: 'object' } },
  },
  {
    method: 'get',
    path: '//readyz',
    tag: 'Health',
    summary: 'Readiness: MySQL, Redis and storage answer',
    description:
      'For the load balancer. At the root, not under /api. 503 while shutting down or when a dependency is down.',
    access: 'public',
    ok: { status: 200, description: 'Ready, with each check', schema: { type: 'object' } },
    errors: { 503: 'Not ready (a dependency is down, or the instance is shutting down)' },
  },

  // ---------- Auth ----------
  {
    method: 'post',
    path: '/auth/login',
    tag: 'Auth',
    summary: 'Sign in',
    description:
      'Starts a session: the response sets the `heron.sid` cookie (HttpOnly, SameSite=Lax). Wrong email and wrong password give the same 401. 10 attempts per email and address per 15 minutes.',
    access: 'public',
    body: json(loginSchema),
    ok: { status: 200, description: 'Signed in; the current user', schema: ref('MeDto') },
    errors: { 429: 'Too many sign-in attempts (`TOO_MANY_ATTEMPTS`)' },
  },
  {
    method: 'post',
    path: '/auth/logout',
    tag: 'Auth',
    summary: 'Sign out',
    access: 'public',
    ok: { status: 204, description: 'Signed out; the session is deleted' },
  },
  {
    method: 'get',
    path: '/auth/me',
    tag: 'Auth',
    summary: 'The signed-in user, their organisation and permissions',
    access: 'signed-in',
    ok: { status: 200, description: 'The current user', schema: ref('MeDto') },
  },

  // ---------- Users ----------
  {
    method: 'get',
    path: '/users',
    tag: 'Users',
    summary: 'List users',
    access: 'users:manage',
    query: listQuerySchema,
    ok: { status: 200, description: 'A page of users', schema: page('UserDto') },
  },
  {
    method: 'post',
    path: '/users',
    tag: 'Users',
    summary: 'Add a user',
    access: 'users:manage',
    body: json(userCreateSchema),
    ok: { status: 201, description: 'The new user', schema: ref('UserDto') },
    errors: { 409: 'That email is already used (`EMAIL_TAKEN`)' },
  },
  {
    method: 'patch',
    path: '/users/{id}',
    tag: 'Users',
    summary: 'Change a user (name, role, timezone, active, password)',
    description: 'A deactivated user is signed out at their next request.',
    access: 'users:manage',
    body: json(userUpdateSchema),
    ok: { status: 200, description: 'The user as it is now', schema: ref('UserDto') },
    errors: { 422: "You can't remove your own Admin access (`SELF_LOCKOUT`)" },
  },

  // ---------- Customers ----------
  {
    method: 'get',
    path: '/customers',
    tag: 'Customers',
    summary: 'List customers',
    access: 'customers:manage',
    query: listQuerySchema,
    ok: { status: 200, description: 'A page of customers', schema: page('CustomerDto') },
  },
  {
    method: 'post',
    path: '/customers',
    tag: 'Customers',
    summary: 'Add a customer',
    description:
      'The address is stored encrypted and never returned here (see `/customers/{id}/address`).',
    access: 'customers:manage',
    body: json(customerCreateSchema),
    ok: { status: 201, description: 'The new customer', schema: ref('CustomerDto') },
    errors: { 409: 'That email is already used in this organisation' },
  },
  {
    method: 'get',
    path: '/customers/{id}',
    tag: 'Customers',
    summary: 'Get a customer',
    access: 'customers:manage',
    ok: { status: 200, description: 'The customer', schema: ref('CustomerDto') },
  },
  {
    method: 'patch',
    path: '/customers/{id}',
    tag: 'Customers',
    summary: 'Change a customer',
    description: '`address: null` removes the saved address; leaving `address` out keeps it.',
    access: 'customers:manage',
    body: json(customerUpdateSchema),
    ok: { status: 200, description: 'The customer as it is now', schema: ref('CustomerDto') },
    errors: { 409: 'That email is already used in this organisation' },
  },
  {
    method: 'get',
    path: '/customers/{id}/address',
    tag: 'Customers',
    summary: 'View the delivery address (to book a collection)',
    description: 'Admins only. Each viewing is recorded in the audit history.',
    access: 'customers:viewAddress',
    ok: {
      status: 200,
      description: 'The decrypted address',
      schema: { type: 'object', required: ['address'], properties: { address: ref('Address') } },
    },
  },

  // ---------- Products & stock ----------
  {
    method: 'get',
    path: '/products',
    tag: 'Products & stock',
    summary: 'List products with stock',
    access: 'signed-in',
    query: productListQuery,
    ok: { status: 200, description: 'A page of products, by SKU', schema: page('ProductDto') },
  },
  {
    method: 'post',
    path: '/products',
    tag: 'Products & stock',
    summary: 'Add a product',
    description: 'Opening stock is recorded as a stock movement.',
    access: 'products:manage',
    body: json(productCreateSchema),
    ok: { status: 201, description: 'The new product', schema: ref('ProductDto') },
    errors: { 409: 'That SKU already exists (`SKU_TAKEN`)' },
  },
  {
    method: 'get',
    path: '/products/{id}',
    tag: 'Products & stock',
    summary: 'Get a product',
    access: 'signed-in',
    ok: { status: 200, description: 'The product', schema: ref('ProductDto') },
  },
  {
    method: 'patch',
    path: '/products/{id}',
    tag: 'Products & stock',
    summary: "Change a product's name or category (not its SKU or stock)",
    access: 'products:manage',
    body: json(productUpdateSchema),
    ok: { status: 200, description: 'The product as it is now', schema: ref('ProductDto') },
  },
  {
    method: 'get',
    path: '/products/{id}/movements',
    tag: 'Products & stock',
    summary: 'Stock movements of a product, newest first',
    access: 'signed-in',
    query: listQuerySchema,
    ok: { status: 200, description: 'A page of movements', schema: page('StockMovementDto') },
  },
  {
    method: 'post',
    path: '/products/{id}/adjustments',
    tag: 'Products & stock',
    summary: 'Adjust stock up or down, with a reason',
    description: 'Reaching 0 emails every Admin.',
    access: 'stock:adjust',
    body: json(stockAdjustmentSchema),
    ok: { status: 201, description: 'The product with its new stock', schema: ref('ProductDto') },
    errors: { 422: "Stock can't go below 0 (`INSUFFICIENT_STOCK`)" },
  },

  // ---------- Returns ----------
  {
    method: 'get',
    path: '/returns',
    tag: 'Returns',
    summary: 'List returns with filters and sorting',
    description:
      'Warehouse users see returns only from the moment they are approved. Several states or reasons are comma-separated.',
    access: 'signed-in',
    query: returnListQuerySchema,
    ok: { status: 200, description: 'A page of returns', schema: page('ReturnSummaryDto') },
  },
  {
    method: 'post',
    path: '/returns',
    tag: 'Returns',
    summary: 'Upload a return form (PDF): creates a return',
    description:
      'The form is read in the background: the return starts with `processingStatus: queued`, and the values appear when it is `done` (or `failed`, with a reason). Text-based PDFs only, up to 10 MB: otherwise 400 `NOT_PDF`, `FILE_TOO_LARGE` or `BAD_UPLOAD`.',
    access: 'returns:create',
    body: { kind: 'multipart', field: 'file', description: 'The return form, a PDF' },
    ok: { status: 201, description: 'The new return', schema: ref('ReturnDto') },
  },
  {
    method: 'get',
    path: '/returns/processing-failures',
    tag: 'Returns',
    summary: "Returns whose form couldn't be read, newest first",
    description:
      'For the Admins\' "Reading failures" page: why each failed, how often it was tried, and who uploaded it (a person or an API key). Retry one with `POST /returns/{id}/extraction/retry`.',
    access: 'processing:view',
    query: listQuerySchema,
    ok: { status: 200, description: 'A page of failures', schema: page('ProcessingFailureDto') },
  },
  {
    method: 'get',
    path: '/returns/approvers',
    tag: 'Returns',
    summary: 'Agents and Admins, for the approver filter',
    access: 'signed-in',
    ok: {
      status: 200,
      description: 'People who can approve',
      schema: list({
        type: 'object',
        properties: {
          id: { type: 'integer' },
          name: { type: 'string' },
          role: { type: 'string', enum: ['agent', 'admin'] },
        },
      }),
    },
  },
  {
    method: 'get',
    path: '/returns/{id}',
    tag: 'Returns',
    summary: 'Get a return with its items, values read from the form and approvals',
    access: 'signed-in',
    ok: { status: 200, description: 'The return', schema: ref('ReturnDto') },
  },
  {
    method: 'patch',
    path: '/returns/{id}',
    tag: 'Returns',
    summary: "Correct the return's values",
    description: `Only while Requested or On hold. ${VERSIONED}`,
    access: 'returns:edit',
    body: json(returnUpdateSchema),
    ok: RETURN_OK,
    errors: STATE_409,
  },
  {
    method: 'put',
    path: '/returns/{id}/items',
    tag: 'Returns',
    summary: 'Replace the returned items',
    description: `Only while Requested or On hold. ${VERSIONED}`,
    access: 'returns:edit',
    body: json(returnItemsSchema),
    ok: RETURN_OK,
    errors: STATE_409,
  },
  {
    method: 'get',
    path: '/returns/{id}/document',
    tag: 'Returns',
    summary: 'The uploaded return form',
    access: 'signed-in',
    ok: { status: 200, description: 'The PDF', file: 'application/pdf' },
  },
  {
    method: 'post',
    path: '/returns/{id}/extraction/retry',
    tag: 'Returns',
    summary: 'Read a form again after reading failed',
    access: 'returns:edit',
    ok: { status: 202, description: 'Queued again; the return', schema: ref('ReturnDto') },
    errors: { 409: "Reading hasn't failed (`NOT_FAILED`)" },
  },
  {
    method: 'get',
    path: '/returns/{id}/history',
    tag: 'Returns',
    summary: 'Everything that happened to a return, oldest first',
    access: 'signed-in',
    ok: { status: 200, description: 'The history', schema: list('HistoryEntryDto') },
  },

  // ---------- Workflow ----------
  {
    method: 'post',
    path: '/returns/{id}/submit',
    tag: 'Workflow',
    summary: 'Submit for approval (or submit again after a hold)',
    description: `Checks the return is complete and within the return window, then the approval rules decide: approved, pending approval or rejected. ${VERSIONED}`,
    access: 'returns:submit',
    body: json(submitSchema, true),
    ok: RETURN_OK,
    errors: {
      ...STATE_409,
      422: 'Incomplete (`INCOMPLETE`, with `details.missing`), outside the return window (`RETURN_WINDOW_CLOSED`) or delivered in the future',
    },
  },
  {
    method: 'post',
    path: '/returns/{id}/approve',
    tag: 'Workflow',
    summary: "Approve as one of the return's approvers",
    description: `Approved once enough approvers have approved. ${VERSIONED}`,
    access: 'returns:approve',
    body: json(approveSchema, true),
    ok: RETURN_OK,
    errors: { ...STATE_409, 422: 'You submitted it (`OWN_SUBMISSION`)' },
  },
  {
    method: 'post',
    path: '/returns/{id}/hold',
    tag: 'Workflow',
    summary: 'Put on hold with a question for the Agent',
    access: 'returns:approve',
    body: json(holdSchema),
    ok: RETURN_OK,
    errors: STATE_409,
  },
  {
    method: 'post',
    path: '/returns/{id}/reject',
    tag: 'Workflow',
    summary: 'Reject with a reason',
    access: 'returns:approve',
    body: json(rejectReturnSchema),
    ok: RETURN_OK,
    errors: STATE_409,
  },
  {
    method: 'post',
    path: '/returns/{id}/reassign',
    tag: 'Workflow',
    summary: "Change a pending return's approvers",
    description: 'Approvals already given are kept. Never the person who submitted it.',
    access: 'returns:reassign',
    body: json(reassignSchema),
    ok: RETURN_OK,
    errors: {
      ...STATE_409,
      422: "An approver isn't an active Agent or Admin, is the submitter, or there are too few (`NOT_ENOUGH_APPROVERS`)",
    },
  },
  {
    method: 'post',
    path: '/returns/{id}/receive',
    tag: 'Workflow',
    summary: 'Record that the parcel arrived',
    description: `Sets the refund due date: today in the organisation's timezone + K days. ${VERSIONED}`,
    access: 'returns:receive',
    body: json(receiveSchema, true),
    ok: RETURN_OK,
    errors: STATE_409,
  },
  {
    method: 'post',
    path: '/returns/{id}/inspect',
    tag: 'Workflow',
    summary: 'Record how many units of each item are resellable',
    description: 'Resellable units go back into stock. Every item must be given.',
    access: 'returns:inspect',
    body: json(inspectSchema),
    ok: RETURN_OK,
    errors: {
      ...STATE_409,
      422: "An item is missing, has more resellable units than returned, or isn't linked to a product",
    },
  },
  {
    method: 'post',
    path: '/returns/{id}/refund',
    tag: 'Workflow',
    summary: 'Record the refund',
    access: 'returns:refund',
    body: json(refundSchema),
    ok: RETURN_OK,
    errors: STATE_409,
  },

  // ---------- Approval rules ----------
  {
    method: 'get',
    path: '/rules',
    tag: 'Approval rules',
    summary: 'List rules in the order they are checked',
    access: 'rules:manage',
    ok: { status: 200, description: 'The rules', schema: list('RuleDto') },
  },
  {
    method: 'post',
    path: '/rules',
    tag: 'Approval rules',
    summary: 'Add a rule (at the end)',
    access: 'rules:manage',
    body: json(ruleInputSchema),
    ok: { status: 201, description: 'The new rule', schema: ref('RuleDto') },
  },
  {
    method: 'post',
    path: '/rules/preview',
    tag: 'Approval rules',
    summary: 'Preview which recent returns a draft rule would catch',
    description:
      "Replays the draft against up to 500 returns submitted in the last 90 days, with the values they were submitted with. Nothing is saved. When editing, pass `ruleId` so the draft takes that rule's place in the order; `decides` counts the matches no earlier rule gets to first.",
    access: 'rules:manage',
    body: json(rulePreviewSchema),
    ok: { status: 200, description: 'What the rule would catch', schema: ref('RulePreviewDto') },
  },
  {
    method: 'put',
    path: '/rules/order',
    tag: 'Approval rules',
    summary: 'Reorder the rules',
    description: 'Send every rule id, in the new order.',
    access: 'rules:manage',
    body: json(ruleOrderSchema),
    ok: { status: 200, description: 'The rules in their new order', schema: list('RuleDto') },
  },
  {
    method: 'patch',
    path: '/rules/{id}',
    tag: 'Approval rules',
    summary: 'Change a rule, or turn it on or off',
    description: 'Returns already decided keep the rule as it was then.',
    access: 'rules:manage',
    body: json(ruleUpdateSchema),
    ok: { status: 200, description: 'The rule as it is now', schema: ref('RuleDto') },
  },
  {
    method: 'delete',
    path: '/rules/{id}',
    tag: 'Approval rules',
    summary: 'Delete a rule',
    access: 'rules:manage',
    ok: { status: 204, description: 'Deleted' },
  },

  // ---------- API keys ----------
  {
    method: 'get',
    path: '/api-keys',
    tag: 'API keys',
    summary: 'List API keys (never the keys themselves)',
    access: 'apiKeys:manage',
    ok: { status: 200, description: 'The keys', schema: list('ApiKeyDto') },
  },
  {
    method: 'post',
    path: '/api-keys',
    tag: 'API keys',
    summary: 'Create an API key for the public API',
    description: 'The key is in this response only; it is stored hashed.',
    access: 'apiKeys:manage',
    body: json(apiKeyCreateSchema),
    ok: { status: 201, description: 'The key, shown once', schema: ref('ApiKeyCreatedDto') },
  },
  {
    method: 'post',
    path: '/api-keys/{id}/revoke',
    tag: 'API keys',
    summary: 'Revoke an API key',
    access: 'apiKeys:manage',
    ok: { status: 200, description: 'The revoked key', schema: ref('ApiKeyDto') },
  },

  // ---------- Webhooks ----------
  {
    method: 'get',
    path: '/webhooks',
    tag: 'Webhooks',
    summary: 'List webhooks',
    access: 'webhooks:manage',
    ok: { status: 200, description: 'The webhooks', schema: list('WebhookDto') },
  },
  {
    method: 'post',
    path: '/webhooks',
    tag: 'Webhooks',
    summary: 'Add a webhook',
    description: 'The signing secret is in this response only.',
    access: 'webhooks:manage',
    body: json(webhookInputSchema),
    ok: { status: 201, description: 'The webhook and its secret', schema: ref('WebhookSecretDto') },
  },
  {
    method: 'patch',
    path: '/webhooks/{id}',
    tag: 'Webhooks',
    summary: 'Change a webhook (address, events, on or off)',
    access: 'webhooks:manage',
    body: json(webhookUpdateSchema),
    ok: { status: 200, description: 'The webhook as it is now', schema: ref('WebhookDto') },
  },
  {
    method: 'delete',
    path: '/webhooks/{id}',
    tag: 'Webhooks',
    summary: 'Delete a webhook and its delivery log',
    access: 'webhooks:manage',
    ok: { status: 204, description: 'Deleted' },
  },
  {
    method: 'post',
    path: '/webhooks/{id}/secret',
    tag: 'Webhooks',
    summary: 'Replace the signing secret',
    access: 'webhooks:manage',
    ok: {
      status: 200,
      description: 'The webhook and its new secret',
      schema: ref('WebhookSecretDto'),
    },
  },
  {
    method: 'post',
    path: '/webhooks/{id}/test',
    tag: 'Webhooks',
    summary: 'Send a `ping` delivery',
    access: 'webhooks:manage',
    ok: {
      status: 202,
      description: 'Queued',
      schema: { type: 'object', properties: { deliveryId: { type: 'integer' } } },
    },
  },
  {
    method: 'get',
    path: '/webhooks/{id}/deliveries',
    tag: 'Webhooks',
    summary: 'Recent deliveries of a webhook',
    access: 'webhooks:manage',
    ok: { status: 200, description: 'The delivery log', schema: list('WebhookDeliveryDto') },
  },
  {
    method: 'post',
    path: '/webhooks/deliveries/{id}/redeliver',
    tag: 'Webhooks',
    summary: 'Send a delivery again',
    access: 'webhooks:manage',
    ok: {
      status: 202,
      description: 'Queued again (`queued` is 0 if it was already waiting)',
      schema: { type: 'object', properties: { queued: { type: 'integer' } } },
    },
  },

  // ---------- Organisation ----------
  {
    method: 'get',
    path: '/settings',
    tag: 'Organisation settings',
    summary: 'Timezone, currency, return window N and refund deadline K',
    access: 'settings:manage',
    ok: { status: 200, description: 'The settings', schema: ref('OrgSettingsDto') },
  },
  {
    method: 'put',
    path: '/settings',
    tag: 'Organisation settings',
    summary: 'Change the settings',
    description:
      'Audited. A new K applies to parcels received from now on; a new N to returns submitted from now on.',
    access: 'settings:manage',
    body: json(orgSettingsSchema),
    ok: { status: 200, description: 'The settings as they are now', schema: ref('OrgSettingsDto') },
  },
  {
    method: 'get',
    path: '/audit',
    tag: 'Audit history',
    summary: 'Audit history, newest first',
    description:
      'Paged with a cursor: pass `nextCursor` as `cursor` for older entries. Dates are in your timezone.',
    access: 'audit:view',
    query: auditQuerySchema,
    ok: { status: 200, description: 'A page of entries', schema: ref('AuditPageDto') },
  },
  {
    method: 'get',
    path: '/audit/actors',
    tag: 'Audit history',
    summary: 'People, API keys and the system, for the "Changed by" filter',
    access: 'audit:view',
    ok: { status: 200, description: 'The actors', schema: list('AuditActorOptionDto') },
  },
  {
    method: 'get',
    path: '/reports',
    tag: 'Reports',
    summary: "Reports by month in the organisation's timezone",
    description:
      'Returns by reason with their value, units inspected (resellable or not), days from approval to refund, and returns overdue now. At most 36 months.',
    access: 'reports:view',
    query: reportQuerySchema,
    ok: { status: 200, description: 'The reports', schema: ref('ReportsDto') },
  },

  // ---------- Exports ----------
  {
    method: 'post',
    path: '/exports',
    tag: 'Exports',
    summary: 'Export the return list as CSV (in the background)',
    description:
      'Send the same filters and sort as `GET /returns` (without paging). The file has the same rows in the same order. At most 3 waiting or running per person.',
    access: 'exports:create',
    body: json(exportCreateSchema, true),
    ok: { status: 202, description: 'Queued', schema: ref('ExportDto') },
    errors: { 409: 'You already have 3 exports in progress (`TOO_MANY_EXPORTS`)' },
  },
  {
    method: 'get',
    path: '/exports',
    tag: 'Exports',
    summary: 'Your last 20 exports',
    access: 'exports:create',
    ok: { status: 200, description: 'Your exports', schema: list('ExportDto') },
  },
  {
    method: 'get',
    path: '/exports/{id}',
    tag: 'Exports',
    summary: 'One of your exports (poll for progress)',
    access: 'exports:create',
    ok: { status: 200, description: 'The export', schema: ref('ExportDto') },
  },
  {
    method: 'get',
    path: '/exports/{id}/download',
    tag: 'Exports',
    summary: 'Download a finished export',
    access: 'exports:create',
    ok: { status: 200, description: 'The CSV file (UTF-8 with BOM)', file: 'text/csv' },
    errors: { 409: 'Not finished yet (`EXPORT_NOT_READY`)' },
  },
];

// ---------- Building the document ----------

const ROLE_NAMES = { agent: 'Agent', warehouse: 'Warehouse', admin: 'Admin' } as const;

function accessText(access: AppOperation['access']) {
  if (access === 'public') return 'No sign-in needed.';
  if (access === 'signed-in') return 'Any signed-in user.';
  const roles = (PERMISSIONS[access] as readonly (keyof typeof ROLE_NAMES)[]).map(
    (r) => ROLE_NAMES[r],
  );
  return `Roles: ${roles.join(', ')} (\`${access}\`).`;
}

function jsonSchema(schema: z.ZodType) {
  const { $schema: _drop, ...rest } = z.toJSONSchema(schema, {
    io: 'input',
    unrepresentable: 'any',
  }) as Record<string, unknown>;
  return rest;
}

function queryParameters(schema: z.ZodObject) {
  return Object.entries(schema.shape).map(([name, field]) => {
    const { description, ...rest } = jsonSchema(field as z.ZodType) as {
      description?: string;
    } & Record<string, unknown>;
    return {
      name,
      in: 'query',
      required: !(field as z.ZodType).safeParse(undefined).success,
      ...(description ? { description } : {}),
      schema: rest,
    };
  });
}

const ERROR_TEXT: Record<number, string> = {
  400: 'Invalid request: `error.details` names the fields',
  401: 'Not signed in, or the session has expired',
  403: 'Your role may not do this (`FORBIDDEN`), or the `X-Heron-Csrf` header is missing (`CSRF`)',
  404: 'Not found in your organisation',
};

function operation(op: AppOperation) {
  const id = op.path.includes('{id}');
  const changes = op.method !== 'get';
  const statuses = new Map<number, string>();
  if (op.query || op.body || id) statuses.set(400, ERROR_TEXT[400]!);
  if (op.access !== 'public') statuses.set(401, ERROR_TEXT[401]!);
  if ((op.access !== 'public' && op.access !== 'signed-in') || changes) {
    statuses.set(403, ERROR_TEXT[403]!);
  }
  if (id) statuses.set(404, ERROR_TEXT[404]!);
  for (const [code, text] of Object.entries(op.errors ?? {})) statuses.set(Number(code), text);

  const responses: Record<string, object> = {};
  const ok = op.ok;
  responses[String(ok.status)] =
    'file' in ok
      ? {
          description: ok.description,
          content: { [ok.file]: { schema: { type: 'string', format: 'binary' } } },
        }
      : ok.schema
        ? { description: ok.description, content: { 'application/json': { schema: ok.schema } } }
        : { description: ok.description };
  for (const [code, text] of [...statuses].sort(([a], [b]) => a - b)) {
    responses[String(code)] = {
      description: text,
      content: { 'application/json': { schema: ref('Error') } },
    };
  }

  const parameters = [
    ...(id
      ? [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }]
      : []),
    ...(op.query ? queryParameters(op.query) : []),
  ];

  let requestBody: object | undefined;
  if (op.body?.kind === 'json') {
    requestBody = {
      required: !op.body.optional,
      content: { 'application/json': { schema: jsonSchema(op.body.schema) } },
    };
  } else if (op.body?.kind === 'multipart') {
    requestBody = {
      required: true,
      content: {
        'multipart/form-data': {
          schema: {
            type: 'object',
            required: [op.body.field],
            properties: {
              [op.body.field]: {
                type: 'string',
                format: 'binary',
                description: op.body.description,
              },
            },
          },
        },
      },
    };
  }

  return {
    tags: [op.tag],
    summary: op.summary,
    description: [op.description, accessText(op.access)].filter(Boolean).join('\n\n'),
    operationId: `${op.method}${op.path.replace(/\/\{id\}/g, 'ById').replace(/[^A-Za-z]+(.)?/g, (_, c: string | undefined) => (c ?? '').toUpperCase())}`,
    ...(op.access === 'public' ? { security: [] } : {}),
    ...(parameters.length ? { parameters } : {}),
    ...(requestBody ? { requestBody } : {}),
    responses,
  };
}

let cached: object | null = null;

export function appOpenApiDocument() {
  if (cached) return cached;
  const paths: Record<string, Record<string, unknown>> = {};
  for (const op of APP_OPERATIONS) {
    // Health checks live at the root, outside /api.
    const root = op.path.startsWith('//');
    const key = root ? op.path.slice(1) : op.path;
    paths[key] ??= root ? { servers: [{ url: '/' }] } : {};
    paths[key]![op.method] = operation(op);
  }
  cached = {
    openapi: '3.1.0',
    info: {
      title: 'Heron Returns app API',
      version: '1.0.0',
      description: [
        'The API the Heron Returns web app uses. Partner systems should use the **public API** instead (choose it at the top right): it has API keys, rate limits and a stable shape.',
        '',
        '**Signing in.** `POST /auth/login` sets the `heron.sid` session cookie; the browser sends it from then on. To try requests here, sign in to the app in this browser first, or call `/auth/login` below.',
        '',
        "**CSRF.** Every request that changes something must carry the header `X-Heron-Csrf: 1` (this page adds it for you). Other sites can't set custom headers, so they can't forge requests with your cookie.",
        '',
        "**Organisation.** Everything is scoped to the signed-in user's organisation: another organisation's ids answer 404. Roles are enforced here; the app only hides what you can't do.",
        '',
        '**Errors** look like `{ "error": { "code", "message", "details" } }`. **Money** is in minor units with a currency code; **times** are ISO 8601 UTC; **dates** are calendar dates.',
        '',
        '**Live updates.** Changes are announced over Socket.IO at `/socket.io` (websocket, same cookie): the app refetches when told something changed.',
      ].join('\n'),
    },
    servers: [{ url: '/api' }],
    security: [{ session: [] }],
    tags: [...new Set(APP_OPERATIONS.map((o) => o.tag))].map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: {
        session: {
          type: 'apiKey',
          in: 'cookie',
          name: 'heron.sid',
          description: 'Set by `POST /auth/login`.',
        },
      },
      schemas: {
        ...DTO_SCHEMAS,
        Error: {
          type: 'object',
          required: ['error'],
          properties: {
            error: {
              type: 'object',
              required: ['code', 'message'],
              properties: {
                code: { type: 'string', examples: ['VALIDATION', 'NOT_FOUND', 'INVALID_STATE'] },
                message: { type: 'string' },
                details: {},
              },
            },
          },
        },
      },
    },
  };
  return cached;
}
