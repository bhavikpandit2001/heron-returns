import type {
  ApiKeyCreateInput,
  ApiKeyCreatedDto,
  ApiKeyDto,
  WebhookDeliveryDto,
  WebhookDto,
  WebhookInput,
  WebhookSecretDto,
} from '@heron/shared';
import { baseApi } from '../../api/baseApi';

export const integrationsApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    listApiKeys: build.query<{ items: ApiKeyDto[] }, void>({
      query: () => 'api/api-keys',
      providesTags: ['ApiKeys'],
    }),
    createApiKey: build.mutation<ApiKeyCreatedDto, ApiKeyCreateInput>({
      query: (body) => ({ url: 'api/api-keys', method: 'POST', body }),
      invalidatesTags: ['ApiKeys'],
    }),
    revokeApiKey: build.mutation<ApiKeyDto, number>({
      query: (id) => ({ url: `api/api-keys/${id}/revoke`, method: 'POST' }),
      invalidatesTags: ['ApiKeys'],
    }),

    listWebhooks: build.query<{ items: WebhookDto[] }, void>({
      query: () => 'api/webhooks',
      providesTags: ['Webhooks'],
    }),
    createWebhook: build.mutation<WebhookSecretDto, WebhookInput>({
      query: (body) => ({ url: 'api/webhooks', method: 'POST', body }),
      invalidatesTags: ['Webhooks'],
    }),
    updateWebhook: build.mutation<WebhookDto, { id: number; patch: Partial<WebhookInput> }>({
      query: ({ id, patch }) => ({ url: `api/webhooks/${id}`, method: 'PATCH', body: patch }),
      invalidatesTags: ['Webhooks'],
    }),
    deleteWebhook: build.mutation<void, number>({
      query: (id) => ({ url: `api/webhooks/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Webhooks'],
    }),
    replaceWebhookSecret: build.mutation<WebhookSecretDto, number>({
      query: (id) => ({ url: `api/webhooks/${id}/secret`, method: 'POST' }),
      invalidatesTags: ['Webhooks'],
    }),
    testWebhook: build.mutation<{ deliveryId: number }, number>({
      query: (id) => ({ url: `api/webhooks/${id}/test`, method: 'POST' }),
      invalidatesTags: (_r, _e, id) => ['Webhooks', { type: 'WebhookDeliveries', id }],
    }),
    listDeliveries: build.query<{ items: WebhookDeliveryDto[] }, number>({
      query: (id) => `api/webhooks/${id}/deliveries`,
      providesTags: (_r, _e, id) => [{ type: 'WebhookDeliveries', id }],
    }),
    redeliver: build.mutation<{ queued: boolean }, { deliveryId: number; webhookId: number }>({
      query: ({ deliveryId }) => ({
        url: `api/webhooks/deliveries/${deliveryId}/redeliver`,
        method: 'POST',
      }),
      invalidatesTags: (_r, _e, { webhookId }) => [
        'Webhooks',
        { type: 'WebhookDeliveries', id: webhookId },
      ],
    }),
  }),
});

export const {
  useListApiKeysQuery,
  useCreateApiKeyMutation,
  useRevokeApiKeyMutation,
  useListWebhooksQuery,
  useCreateWebhookMutation,
  useUpdateWebhookMutation,
  useDeleteWebhookMutation,
  useReplaceWebhookSecretMutation,
  useTestWebhookMutation,
  useListDeliveriesQuery,
  useRedeliverMutation,
} = integrationsApi;
