import type { HealthResponse, ReadinessResponse } from '@heron/shared';
import { baseApi } from '../../api/baseApi';

export const statusApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getHealth: build.query<HealthResponse, void>({
      query: () => ({ url: 'healthz' }),
      keepUnusedDataFor: 0,
    }),
    // 503 still carries the per-dependency report, so treat it as data, not an error.
    getReadiness: build.query<ReadinessResponse, void>({
      query: () => ({
        url: 'readyz',
        validateStatus: (res) => res.status === 200 || res.status === 503,
      }),
      keepUnusedDataFor: 0,
    }),
  }),
});

export const { useGetHealthQuery, useGetReadinessQuery } = statusApi;
