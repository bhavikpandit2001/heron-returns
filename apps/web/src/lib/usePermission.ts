import { can, type Permission } from '@heron/shared';
import { useAppSelector } from '../app/hooks';
import { selectUser } from '../features/auth/authSlice';

/** UI only: hides what a role can't use. The API enforces the same rules. */
export function usePermission(permission: Permission): boolean {
  const user = useAppSelector(selectUser);
  return user ? can(user.role, permission) : false;
}

export function useCurrentUser() {
  const user = useAppSelector(selectUser);
  if (!user) throw new Error('useCurrentUser used outside a signed-in route');
  return user;
}
