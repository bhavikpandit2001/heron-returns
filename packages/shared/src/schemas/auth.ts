import { z } from 'zod';
import type { Role } from '../domain.js';
import { emailSchema } from './common.js';

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Enter your password').max(200),
});
export type LoginInput = z.infer<typeof loginSchema>;

export interface MeDto {
  id: number;
  name: string;
  email: string;
  role: Role;
  timezone: string;
  organisation: { id: number; name: string; timezone: string; currency: string };
}
