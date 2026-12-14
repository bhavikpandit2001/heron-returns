import type {
  Address,
  CustomerCreateInput,
  CustomerDto,
  CustomerUpdateInput,
  ListQuery,
  Paginated,
} from '@heron/shared';
import { baseApi } from '../../api/baseApi';

export const customersApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    listCustomers: build.query<Paginated<CustomerDto>, Partial<ListQuery>>({
      query: (params) => ({ url: 'api/customers', params }),
      providesTags: ['Customers'],
    }),
    createCustomer: build.mutation<CustomerDto, CustomerCreateInput>({
      query: (body) => ({ url: 'api/customers', method: 'POST', body }),
      invalidatesTags: ['Customers'],
    }),
    updateCustomer: build.mutation<CustomerDto, { id: number; patch: CustomerUpdateInput }>({
      query: ({ id, patch }) => ({ url: `api/customers/${id}`, method: 'PATCH', body: patch }),
      invalidatesTags: ['Customers'],
    }),
    // Not cached: every view is a separate, audited request.
    getCustomerAddress: build.query<{ address: Address }, number>({
      query: (id) => `api/customers/${id}/address`,
      keepUnusedDataFor: 0,
    }),
  }),
});

export const {
  useListCustomersQuery,
  useCreateCustomerMutation,
  useUpdateCustomerMutation,
  useLazyGetCustomerAddressQuery,
} = customersApi;
