import {
  createApi,
  fetchBaseQuery,
  type BaseQueryFn,
  type FetchArgs,
  type FetchBaseQueryError,
} from '@reduxjs/toolkit/query/react';
import { sessionExpired } from '../features/auth/authSlice';

const rawBaseQuery = fetchBaseQuery({
  // Same origin as the page (nginx serves web and API together). Absolute, because
  // Node's Request (used in tests) rejects relative URLs.
  baseUrl: `${window.location.origin}/`,
  credentials: 'include',
  prepareHeaders: (headers) => {
    headers.set('Accept', 'application/json');
    // CSRF: the API refuses state-changing requests without this header.
    headers.set('X-Heron-Csrf', '1');
    return headers;
  },
});

/** A 401 anywhere means the session ended: drop the user so the app shows sign-in. */
const baseQuery: BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError> = async (
  args,
  api,
  extra,
) => {
  const result = await rawBaseQuery(args, api, extra);
  const url = typeof args === 'string' ? args : args.url;
  if (result.error?.status === 401 && !url.endsWith('auth/login')) {
    api.dispatch(sessionExpired());
  }
  return result;
};

/**
 * Single RTK Query API slice. Feature modules add endpoints with
 * `baseApi.injectEndpoints(...)`, so there is one cache and one middleware.
 */
export const baseApi = createApi({
  reducerPath: 'api',
  baseQuery,
  tagTypes: [
    'Me',
    'Users',
    'Customers',
    'Products',
    'Movements',
    'Returns',
    'ReturnHistory',
    'Rules',
    'ApiKeys',
    'Webhooks',
    'WebhookDeliveries',
  ],
  endpoints: () => ({}),
});
