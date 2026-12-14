import type { FetchBaseQueryError } from '@reduxjs/toolkit/query';
import type { SerializedError } from '@reduxjs/toolkit';
import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';

interface ApiErrorBody {
  error?: {
    code?: string;
    message?: string;
    details?: { fields?: { field: string | null; message: string }[] };
  };
}

type AnyError = FetchBaseQueryError | SerializedError | undefined | unknown;

function body(err: AnyError): ApiErrorBody | undefined {
  if (err && typeof err === 'object' && 'data' in err) return err.data as ApiErrorBody;
  return undefined;
}

/** Human message for an API error, falling back to a generic one. */
export function errorMessage(err: AnyError, fallback = 'Something went wrong. Please try again.') {
  const b = body(err);
  if (b?.error?.message) return b.error.message;
  if (err && typeof err === 'object' && 'status' in err && err.status === 'FETCH_ERROR') {
    return "Can't reach the server. Check your connection.";
  }
  return fallback;
}

export function errorCode(err: AnyError): string | undefined {
  return body(err)?.error?.code;
}

/** Puts the API's per-field validation messages onto the form; returns true if any matched. */
export function applyFieldErrors<T extends FieldValues>(
  err: AnyError,
  setError: UseFormSetError<T>,
) {
  const fields = body(err)?.error?.details?.fields ?? [];
  for (const f of fields) {
    if (f.field) setError(f.field as Path<T>, { type: 'server', message: f.message });
  }
  return fields.some((f) => f.field);
}

/** The API's per-field validation messages, keyed by field (null if there are none). */
export function fieldErrors(err: AnyError): Record<string, string> | null {
  const fields = (body(err)?.error?.details?.fields ?? []).filter((f) => f.field);
  if (fields.length === 0) return null;
  return Object.fromEntries(fields.map((f) => [f.field as string, f.message]));
}
