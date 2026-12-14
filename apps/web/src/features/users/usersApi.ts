import type {
  ListQuery,
  Paginated,
  UserCreateInput,
  UserDto,
  UserUpdateInput,
} from '@heron/shared';
import { baseApi } from '../../api/baseApi';

export const usersApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    listUsers: build.query<Paginated<UserDto>, Partial<ListQuery>>({
      query: (params) => ({ url: 'api/users', params }),
      providesTags: ['Users'],
    }),
    createUser: build.mutation<UserDto, UserCreateInput>({
      query: (body) => ({ url: 'api/users', method: 'POST', body }),
      invalidatesTags: ['Users'],
    }),
    updateUser: build.mutation<UserDto, { id: number; patch: UserUpdateInput }>({
      query: ({ id, patch }) => ({ url: `api/users/${id}`, method: 'PATCH', body: patch }),
      invalidatesTags: ['Users'],
    }),
  }),
});

export const { useListUsersQuery, useCreateUserMutation, useUpdateUserMutation } = usersApi;
