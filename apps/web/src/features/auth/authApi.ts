import type { LoginInput, MeDto } from '@heron/shared';
import { baseApi } from '../../api/baseApi';
import { announceAccount } from '../../lib/authSync';
import { signedIn, signedOut } from './authSlice';

export const authApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    me: build.query<MeDto, void>({
      query: () => 'api/auth/me',
      providesTags: ['Me'],
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          dispatch(signedIn(data));
        } catch {
          dispatch(signedOut());
        }
      },
    }),
    login: build.mutation<MeDto, LoginInput>({
      query: (body) => ({ url: 'api/auth/login', method: 'POST', body }),
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          // Another user may have been signed in on this tab: start from a clean cache.
          dispatch(baseApi.util.resetApiState());
          dispatch(signedIn(data));
          announceAccount(data.id);
        } catch {
          // Failed sign-in: the form shows the error from the mutation result.
        }
      },
    }),
    logout: build.mutation<void, void>({
      query: () => ({ url: 'api/auth/logout', method: 'POST' }),
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        await queryFulfilled.catch(() => undefined);
        dispatch(signedOut());
        dispatch(baseApi.util.resetApiState());
        announceAccount(null);
      },
    }),
  }),
});

export const { useMeQuery, useLoginMutation, useLogoutMutation } = authApi;
