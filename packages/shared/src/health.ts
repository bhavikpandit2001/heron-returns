export type CheckStatus = 'ok' | 'fail';

export interface HealthResponse {
  status: CheckStatus;
  instance: string;
  uptimeSeconds: number;
}

export interface ReadinessResponse {
  status: CheckStatus;
  instance: string;
  checks: Record<string, { status: CheckStatus; latencyMs: number; error?: string }>;
}
