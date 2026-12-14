import { z } from 'zod';
import { ROLES, type Role } from '../domain.js';
import { emailSchema, timezoneSchema } from './common.js';

export const passwordSchema = z
  .string()
  .min(10, 'Use at least 10 characters')
  .max(200, 'Use at most 200 characters');

export const userCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: emailSchema,
  role: z.enum(ROLES),
  timezone: timezoneSchema,
  password: passwordSchema,
});
export type UserCreateInput = z.infer<typeof userCreateSchema>;

export const userUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    role: z.enum(ROLES),
    timezone: timezoneSchema,
    isActive: z.boolean(),
    password: passwordSchema,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });
export type UserUpdateInput = z.infer<typeof userUpdateSchema>;

export interface UserDto {
  id: number;
  name: string;
  email: string;
  role: Role;
  timezone: string;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}
