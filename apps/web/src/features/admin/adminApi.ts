import type {
  AuditActorOptionDto,
  AuditPageDto,
  AuditParams,
  ExportDto,
  OrgSettingsDto,
  OrgSettingsInput,
  ReportsDto,
  ReturnListParams,
} from '@heron/shared';
import { baseApi } from '../../api/baseApi';

export const adminApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getSettings: build.query<OrgSettingsDto, void>({
      query: () => 'api/settings',
      providesTags: ['Settings'],
    }),
    saveSettings: build.mutation<OrgSettingsDto, OrgSettingsInput>({
      query: (body) => ({ url: 'api/settings', method: 'PUT', body }),
      // The header shows the timezone; lists show overdue against it.
      invalidatesTags: ['Settings', 'Me', 'Returns', 'Reports', 'Audit'],
    }),

    listAudit: build.query<AuditPageDto, AuditParams>({
      query: (params) => ({ url: 'api/audit', params }),
      providesTags: ['Audit'],
    }),
    auditActors: build.query<{ items: AuditActorOptionDto[] }, void>({
      query: () => 'api/audit/actors',
      providesTags: ['Audit'],
    }),

    getReports: build.query<ReportsDto, { from: string; to: string }>({
      query: (params) => ({ url: 'api/reports', params }),
      providesTags: ['Reports'],
    }),

    listExports: build.query<{ items: ExportDto[] }, void>({
      query: () => 'api/exports',
      providesTags: ['Exports'],
    }),
    createExport: build.mutation<ExportDto, Omit<ReturnListParams, 'page' | 'pageSize'>>({
      query: (body) => ({ url: 'api/exports', method: 'POST', body }),
      invalidatesTags: ['Exports'],
    }),
  }),
});

export const {
  useGetSettingsQuery,
  useSaveSettingsMutation,
  useListAuditQuery,
  useAuditActorsQuery,
  useGetReportsQuery,
  useListExportsQuery,
  useCreateExportMutation,
} = adminApi;
