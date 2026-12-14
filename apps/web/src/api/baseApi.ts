import {
  createApi,
  fetchBaseQuery,
  type BaseQueryFn,
  type FetchArgs,
  type FetchBaseQueryError,
} from '@reduxjs/toolkit/query/react';
import { sessionExpired } from '../features/auth/authSlice';
import { reloadForAccountChange } from '../lib/authSync';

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

/**
 * A 401 anywhere means the session ended: drop the user so the app shows sign-in. An answer
 * for a different user than this tab shows means someone signed in as another account in
 * another tab: reload as that account rather than act as the wrong person.
 */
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
  const answeredFor = result.meta?.response?.headers.get('X-Heron-User');
  const shown = (api.getState() as { auth?: { user?: { id: number } | null } }).auth?.user?.id;
  if (answeredFor && shown !== undefined && Number(answeredFor) !== shown) {
    reloadForAccountChange();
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
    'Settings',
    'Audit',
    'Reports',
    'Exports',
  ],
  endpoints: () => ({}),
});
