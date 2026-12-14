import type {
  ListQuery,
  Paginated,
  ProductCategory,
  ProductCreateInput,
  ProductDto,
  ProductUpdateInput,
  StockAdjustmentInput,
  StockMovementDto,
} from '@heron/shared';
import { baseApi } from '../../api/baseApi';

export const productsApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    listProducts: build.query<
      Paginated<ProductDto>,
      Partial<ListQuery> & { category?: ProductCategory }
    >({
      query: (params) => ({ url: 'api/products', params }),
      providesTags: ['Products'],
    }),
    getProduct: build.query<ProductDto, number>({
      query: (id) => `api/products/${id}`,
      providesTags: (_r, _e, id) => [{ type: 'Products', id }],
    }),
    createProduct: build.mutation<ProductDto, ProductCreateInput>({
      query: (body) => ({ url: 'api/products', method: 'POST', body }),
      invalidatesTags: ['Products'],
    }),
    updateProduct: build.mutation<ProductDto, { id: number; patch: ProductUpdateInput }>({
      query: ({ id, patch }) => ({ url: `api/products/${id}`, method: 'PATCH', body: patch }),
      invalidatesTags: (_r, _e, { id }) => ['Products', { type: 'Products', id }],
    }),
    listMovements: build.query<Paginated<StockMovementDto>, { id: number; page?: number }>({
      query: ({ id, page = 1 }) => ({ url: `api/products/${id}/movements`, params: { page } }),
      providesTags: (_r, _e, { id }) => [{ type: 'Movements', id }],
    }),
    adjustStock: build.mutation<ProductDto, { id: number } & StockAdjustmentInput>({
      query: ({ id, ...body }) => ({ url: `api/products/${id}/adjustments`, method: 'POST', body }),
      invalidatesTags: (_r, _e, { id }) => [
        'Products',
        { type: 'Products', id },
        { type: 'Movements', id },
      ],
    }),
  }),
});

export const {
  useListProductsQuery,
  useGetProductQuery,
  useCreateProductMutation,
  useUpdateProductMutation,
  useListMovementsQuery,
  useAdjustStockMutation,
} = productsApi;
