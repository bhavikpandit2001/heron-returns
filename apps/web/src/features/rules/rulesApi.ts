import type { RuleDto, RuleInput, RulePreviewDto, RulePreviewInput } from '@heron/shared';
import { baseApi } from '../../api/baseApi';

export const rulesApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    listRules: build.query<{ items: RuleDto[] }, void>({
      query: () => 'api/rules',
      providesTags: ['Rules'],
    }),
    createRule: build.mutation<RuleDto, RuleInput>({
      query: (body) => ({ url: 'api/rules', method: 'POST', body }),
      invalidatesTags: ['Rules'],
    }),
    updateRule: build.mutation<RuleDto, { id: number; patch: Partial<RuleInput> }>({
      query: ({ id, patch }) => ({ url: `api/rules/${id}`, method: 'PATCH', body: patch }),
      invalidatesTags: ['Rules'],
    }),
    /** Nothing is saved: a mutation only so it runs when asked, not on every keystroke. */
    previewRule: build.mutation<RulePreviewDto, RulePreviewInput>({
      query: (body) => ({ url: 'api/rules/preview', method: 'POST', body }),
    }),
    deleteRule: build.mutation<void, number>({
      query: (id) => ({ url: `api/rules/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Rules'],
    }),
    reorderRules: build.mutation<{ items: RuleDto[] }, number[]>({
      query: (ids) => ({ url: 'api/rules/order', method: 'PUT', body: { ids } }),
      // Show the new order at once; put it back if the server refuses.
      async onQueryStarted(ids, { dispatch, queryFulfilled }) {
        const patch = dispatch(
          rulesApi.util.updateQueryData('listRules', undefined, (draft) => {
            draft.items.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
          }),
        );
        await queryFulfilled.catch(() => patch.undo());
      },
      invalidatesTags: ['Rules'],
    }),
  }),
});

export const {
  useListRulesQuery,
  useCreateRuleMutation,
  useUpdateRuleMutation,
  useDeleteRuleMutation,
  usePreviewRuleMutation,
  useReorderRulesMutation,
} = rulesApi;
