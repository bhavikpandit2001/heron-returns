import type {
  Paginated,
  ReturnDto,
  ReturnItemsInput,
  ReturnListQuery,
  ReturnSummaryDto,
  ReturnUpdateInput,
} from '@heron/shared';
import { baseApi } from '../../api/baseApi';

export const returnsApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    listReturns: build.query<Paginated<ReturnSummaryDto>, Partial<ReturnListQuery>>({
      query: (params) => ({ url: 'api/returns', params }),
      providesTags: ['Returns'],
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
      invalidatesTags: ['Returns'],
    }),
    updateReturnItems: build.mutation<ReturnDto, { id: number } & ReturnItemsInput>({
      query: ({ id, ...body }) => ({ url: `api/returns/${id}/items`, method: 'PUT', body }),
      async onQueryStarted({ id }, { dispatch, queryFulfilled }) {
        const { data } = await queryFulfilled.catch(() => ({ data: null }));
        if (data) dispatch(returnsApi.util.upsertQueryData('getReturn', id, data));
      },
    }),
    retryExtraction: build.mutation<ReturnDto, number>({
      query: (id) => ({ url: `api/returns/${id}/extraction/retry`, method: 'POST' }),
      invalidatesTags: (_r, _e, id) => ['Returns', { type: 'Returns', id }],
    }),
  }),
});

export const {
  useListReturnsQuery,
  useGetReturnQuery,
  useUploadReturnMutation,
  useUpdateReturnMutation,
  useUpdateReturnItemsMutation,
  useRetryExtractionMutation,
} = returnsApi;
