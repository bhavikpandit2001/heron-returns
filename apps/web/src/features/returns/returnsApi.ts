import type {
  HistoryEntryDto,
  Paginated,
  ProcessingFailureDto,
  ReturnDto,
  ReturnItemsInput,
  ReturnListParams,
  ReturnSummaryDto,
  ReturnUpdateInput,
} from '@heron/shared';
import { baseApi } from '../../api/baseApi';

export type { ReturnListParams };

export type WorkflowAction =
  'submit' | 'approve' | 'hold' | 'reject' | 'reassign' | 'receive' | 'inspect' | 'refund';

export const returnsApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    listReturns: build.query<Paginated<ReturnSummaryDto>, ReturnListParams>({
      query: (params) => ({ url: 'api/returns', params }),
      providesTags: [{ type: 'Returns', id: 'LIST' }],
    }),
    /** Agents and Admins, for the approver filter. */
    listApprovers: build.query<{ items: { id: number; name: string; role: string }[] }, void>({
      query: () => 'api/returns/approvers',
      providesTags: ['Users'],
    }),
    getReturn: build.query<ReturnDto, number>({
      query: (id) => `api/returns/${id}`,
      providesTags: (_r, _e, id) => [{ type: 'Returns', id }],
    }),
    uploadReturn: build.mutation<ReturnDto, File>({
      query: (file) => {
        const body = new FormData();
        body.append('file', file);
        return { url: 'api/returns', method: 'POST', body };
      },
      invalidatesTags: ['Returns'],
    }),
    updateReturn: build.mutation<ReturnDto, { id: number; patch: ReturnUpdateInput }>({
      query: ({ id, patch }) => ({ url: `api/returns/${id}`, method: 'PATCH', body: patch }),
      async onQueryStarted({ id }, { dispatch, queryFulfilled }) {
        const { data } = await queryFulfilled.catch(() => ({ data: null }));
        if (data) dispatch(returnsApi.util.upsertQueryData('getReturn', id, data));
      },
      invalidatesTags: (_r, _e, { id }) => ['Returns', { type: 'ReturnHistory', id }],
    }),
    updateReturnItems: build.mutation<ReturnDto, { id: number } & ReturnItemsInput>({
      query: ({ id, ...body }) => ({ url: `api/returns/${id}/items`, method: 'PUT', body }),
      async onQueryStarted({ id }, { dispatch, queryFulfilled }) {
        const { data } = await queryFulfilled.catch(() => ({ data: null }));
        if (data) dispatch(returnsApi.util.upsertQueryData('getReturn', id, data));
      },
      invalidatesTags: (_r, _e, { id }) => [{ type: 'ReturnHistory', id }],
    }),
    getReturnHistory: build.query<{ items: HistoryEntryDto[] }, number>({
      query: (id) => `api/returns/${id}/history`,
      providesTags: (_r, _e, id) => [{ type: 'ReturnHistory', id }],
    }),
    /** Every workflow step: submit, approve, hold, reject, reassign, receive, inspect, refund. */
    returnAction: build.mutation<ReturnDto, { id: number; action: WorkflowAction; body?: object }>({
      query: ({ id, action, body }) => ({
        url: `api/returns/${id}/${action}`,
        method: 'POST',
        body: body ?? {},
      }),
      async onQueryStarted({ id }, { dispatch, queryFulfilled }) {
        const { data } = await queryFulfilled.catch(() => ({ data: null }));
        if (data) dispatch(returnsApi.util.upsertQueryData('getReturn', id, data));
      },
      // The list and the history change too; a failed action may mean the return moved on.
      invalidatesTags: (_r, error, { id, action }) => [
        'Returns',
        { type: 'ReturnHistory', id },
        // Inspection puts units back into stock.
        ...(action === 'inspect' ? (['Products', 'Movements'] as const) : []),
        ...(error ? [{ type: 'Returns' as const, id }] : []),
      ],
    }),
    listProcessingFailures: build.query<
      Paginated<ProcessingFailureDto>,
      { page: number; pageSize: number; search?: string }
    >({
      query: (params) => ({ url: 'api/returns/processing-failures', params }),
      providesTags: ['Returns'],
    }),
    retryExtraction: build.mutation<ReturnDto, number>({
      query: (id) => ({ url: `api/returns/${id}/extraction/retry`, method: 'POST' }),
      invalidatesTags: (_r, _e, id) => ['Returns', { type: 'Returns', id }],
    }),
  }),
});

export const {
  useListReturnsQuery,
  useListApproversQuery,
  useGetReturnQuery,
  useUploadReturnMutation,
  useUpdateReturnMutation,
  useUpdateReturnItemsMutation,
  useRetryExtractionMutation,
  useListProcessingFailuresQuery,
  useGetReturnHistoryQuery,
  useReturnActionMutation,
} = returnsApi;
