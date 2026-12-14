import { DEFAULT_RATE_LIMIT, MAX_RATE_LIMIT, WEBHOOK_EVENTS } from '@heron/shared';
import { z } from 'zod';
import {
  createReturnFields,
  errorBody,
  listReturnsQuery,
  publicReturn,
  refundBody,
  returnPage,
  shipmentBody,
  shipmentResult,
  stockLevel,
} from './schemas.js';

/**
 * OpenAPI 3.1 description of /api/v1, generated from the same Zod schemas that validate the
 * requests. Served at /api/v1/openapi.json and shown with Swagger UI at /api/docs.
 */
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

function components() {
  const registry = z.registry<{ id: string }>();
  for (const [id, schema] of Object.entries({
    Return: publicReturn,
    ReturnPage: returnPage,
    StockLevel: stockLevel,
    Shipment: shipmentResult,
    Error: errorBody,
    RefundRequest: refundBody,
    ShipmentRequest: shipmentBody,
  })) {
    registry.add(schema, { id });
  }
  const out = z.toJSONSchema(registry, {
    uri: (id) => `#/components/schemas/${id}`,
    io: 'output',
    unrepresentable: 'any',
  });
  const schemas: Record<string, unknown> = {};
  for (const [id, schema] of Object.entries(out.schemas)) {
    const { $schema: _drop, $id: _id, ...rest } = schema as Record<string, unknown>;
    schemas[id] = rest;
  }
  return schemas;
}

function queryParameters(schema: z.ZodObject) {
  return Object.entries(schema.shape).map(([name, field]) => {
    const json = z.toJSONSchema(field as z.ZodType, { io: 'input', unrepresentable: 'any' }) as {
      description?: string;
      examples?: unknown[];
    } & Record<string, unknown>;
    const { $schema: _drop, description, ...rest } = json;
    return {
      name,
      in: 'query',
      required: !(field as z.ZodType).safeParse(undefined).success,
      description,
      schema: rest,
    };
  });
}

const errors = (...codes: number[]) =>
  Object.fromEntries(
    codes.map((code) => [
      String(code),
      {
        description: {
          400: 'Invalid request (see `error.details`)',
          401: 'Missing, unknown or revoked API key',
          403: 'This key is read-only',
          404: 'Not found in your organisation',
          409: 'The return is not in a state that allows this',
          422: 'Refused by a business rule (e.g. not enough stock)',
          429: 'Rate limit reached; see Retry-After',
        }[code],
        content: { 'application/json': { schema: ref('Error') } },
      },
    ]),
  );

const json = (schema: object, description: string) => ({
  description,
  content: { 'application/json': { schema } },
});

let cached: object | null = null;

export function openApiDocument() {
  cached ??= {
    openapi: '3.1.0',
    info: {
      title: 'Heron Returns public API',
      version: '1.0.0',
      description: [
        'For partner systems (online shops, payment and warehouse systems).',
        '',
        '**Authentication.** An Admin creates an API key under *API keys* in the app. Send it on every request: `Authorization: Bearer hr_live_…`. Read-only keys can use the GET endpoints; read-write keys can use all of them. A key only ever sees its own organisation.',
        '',
        `**Rate limit.** Each key has its own limit, chosen when it is created: ${DEFAULT_RATE_LIMIT} requests a minute unless the Admin chose otherwise (10 to ${MAX_RATE_LIMIT}). Every response carries \`X-RateLimit-Limit\`, \`X-RateLimit-Remaining\` and \`X-RateLimit-Reset\` (seconds). Past the limit the API answers **429** with \`Retry-After\` (seconds).`,
        '',
        '**Pagination.** Lists are ordered by last change, oldest first, and paged with an opaque cursor: pass `next_cursor` from one page as `cursor` for the next, until it is null. To keep in sync, remember the newest `updated_at` you have seen and ask with `changed_since`; a return changed while you page appears again later, so treat rows as "upsert by id".',
        '',
        '**Money** is in minor units (pence, cents) with an ISO currency code. **Times** are ISO 8601 in UTC; dates are calendar dates.',
        '',
        `**Webhooks.** Admins can also register URLs for the events ${WEBHOOK_EVENTS.map((e) => `\`${e}\``).join(', ')}. Each delivery is a POST with a JSON body \`{ id, type, created_at, data }\` and the headers \`X-Heron-Event\`, \`X-Heron-Delivery-Id\`, \`X-Heron-Timestamp\` and \`X-Heron-Signature: sha256=<hex>\`, the HMAC-SHA256 of \`<timestamp>.<raw body>\` with the webhook's secret. Answer 2xx within 10 seconds; otherwise it is retried after 1 min, 5 min, 30 min, 2 h and 6 h.`,
      ].join('\n'),
    },
    servers: [{ url: '/api/v1' }],
    security: [{ apiKey: [] }],
    components: {
      securitySchemes: {
        apiKey: { type: 'http', scheme: 'bearer', bearerFormat: 'hr_live_<prefix>_<secret>' },
      },
      schemas: components(),
    },
    paths: {
      '/returns': {
        get: {
          summary: 'List returns',
          description: 'Filtered by state and by "changed since"; cursor-paged.',
          operationId: 'listReturns',
          parameters: queryParameters(listReturnsQuery),
          responses: {
            200: json(ref('ReturnPage'), 'A page of returns'),
            ...errors(400, 401, 429),
          },
        },
        post: {
          summary: 'Create a return from a PDF form',
          description:
            'Uploads the return form; it is read automatically (watch `processing_status`). Needs a read-write key. With `external_ref`, repeating the request returns the first return with status 200.',
          operationId: 'createReturn',
          requestBody: {
            required: true,
            content: {
              'multipart/form-data': {
                schema: {
                  type: 'object',
                  required: ['file'],
                  properties: {
                    file: {
                      type: 'string',
                      format: 'binary',
                      description: 'The PDF, up to 10 MB.',
                    },
                    ...(
                      z.toJSONSchema(createReturnFields, { io: 'input' }) as {
                        properties: object;
                      }
                    ).properties,
                  },
                },
              },
            },
          },
          responses: {
            201: json(ref('Return'), 'Created'),
            200: json(ref('Return'), 'Already created with this external_ref'),
            ...errors(400, 401, 403, 429),
          },
        },
      },
      '/returns/{id}': {
        get: {
          summary: 'Get one return, with its items',
          operationId: 'getReturn',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
          responses: {
            200: json(ref('Return'), 'The return'),
            ...errors(401, 404, 429),
          },
        },
      },
      '/returns/{id}/refund': {
        post: {
          summary: 'Record the refund of an Inspected return',
          operationId: 'refundReturn',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
          requestBody: {
            required: true,
            content: { 'application/json': { schema: ref('RefundRequest') } },
          },
          responses: {
            200: json(ref('Return'), 'Refunded'),
            ...errors(400, 401, 403, 404, 409, 429),
          },
        },
      },
      '/products/{sku}/stock': {
        get: {
          summary: "Get a product's stock level",
          operationId: 'getStock',
          parameters: [{ name: 'sku', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            200: json(ref('StockLevel'), 'Stock level'),
            ...errors(401, 404, 429),
          },
        },
      },
      '/products/{sku}/shipments': {
        post: {
          summary: 'Record a shipment (units sold and shipped)',
          description: 'Takes the units out of stock. Refused with 422 if there are not enough.',
          operationId: 'recordShipment',
          parameters: [{ name: 'sku', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: { 'application/json': { schema: ref('ShipmentRequest') } },
          },
          responses: {
            201: json(ref('Shipment'), 'Recorded'),
            ...errors(400, 401, 403, 404, 422, 429),
          },
        },
      },
    },
  };
  return cached;
}
