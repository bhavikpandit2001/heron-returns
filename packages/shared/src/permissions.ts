import type { Role } from './domain.js';

/**
 * Single source of truth for role permissions.
 * The API enforces these; the web app only uses them to hide UI.
 */
export const PERMISSIONS = {
  'returns:create': ['agent', 'admin'],
  'returns:edit': ['agent', 'admin'],
  'returns:submit': ['agent', 'admin'],
  'returns:approve': ['agent', 'admin'],
  'returns:reassign': ['admin'],
  'returns:receive': ['warehouse'],
  'returns:inspect': ['warehouse'],
  'returns:refund': ['admin'],
  /** The list of return forms that couldn't be read. */
  'processing:view': ['admin'],
  'customers:manage': ['agent', 'admin'],
  'customers:viewAddress': ['admin'],
  'products:manage': ['admin'],
  'stock:adjust': ['warehouse', 'admin'],
  'rules:manage': ['admin'],
  'users:manage': ['admin'],
  'apiKeys:manage': ['admin'],
  'webhooks:manage': ['admin'],
  'reports:view': ['admin'],
  'exports:create': ['agent', 'admin'],
  'audit:view': ['admin'],
  'settings:manage': ['admin'],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly Role[]).includes(role);
}
