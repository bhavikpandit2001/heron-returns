import { z } from 'zod';
import { emailSchema, timezoneSchema } from './common.js';

export const addressSchema = z.object({
  line1: z.string().trim().min(1, 'Enter the first address line').max(200),
  line2: z.string().trim().max(200).optional().default(''),
  city: z.string().trim().min(1, 'Enter the city').max(100),
  region: z.string().trim().max(100).optional().default(''),
  postcode: z.string().trim().min(1, 'Enter the postcode').max(20),
  country: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, 'Use a 2-letter country code, e.g. GB'),
});
export type Address = z.infer<typeof addressSchema>;

export const customerCreateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  email: emailSchema,
  timezone: timezoneSchema,
  address: addressSchema.optional(),
});
export type CustomerCreateInput = z.infer<typeof customerCreateSchema>;

/** `address: null` removes the saved address; leaving it out keeps it. */
export const customerUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    email: emailSchema,
    timezone: timezoneSchema,
    address: addressSchema.nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });
export type CustomerUpdateInput = z.infer<typeof customerUpdateSchema>;

/**
 * The address is write-only for Agents: they only learn whether one is saved.
 * Admins read it through a separate, audited endpoint.
 */
export interface CustomerDto {
  id: number;
  name: string;
  email: string;
  timezone: string;
  hasAddress: boolean;
  addressUpdatedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
