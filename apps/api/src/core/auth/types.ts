import type { Role } from '@heron/shared';

/** Who is making a request. API keys join in Phase 5. */
export type Actor =
  { type: 'user'; userId: number } | { type: 'api_key'; apiKeyId: number } | { type: 'system' };

export interface AuthContext {
  userId: number;
  orgId: number;
  role: Role;
  name: string;
  email: string;
  timezone: string;
}

declare module 'express-session' {
  interface SessionData {
    userId?: number;
  }
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export const userActor = (auth: AuthContext): Actor => ({ type: 'user', userId: auth.userId });
