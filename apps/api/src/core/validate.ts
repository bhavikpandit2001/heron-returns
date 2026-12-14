import type { z } from 'zod';
import { HttpError } from './errors.js';

/** Parses input with a Zod schema; invalid input becomes a 400 listing each field's problem. */
export function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const fields = result.error.issues.map((i) => ({
    field: i.path.join('.') || null,
    message: i.message,
  }));
  throw new HttpError(400, 'VALIDATION', 'Some fields need attention', { fields });
}
