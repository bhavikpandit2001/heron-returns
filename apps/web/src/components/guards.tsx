import type { Permission } from '@heron/shared';
import { Center, Loader } from '@mantine/core';
import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAppSelector } from '../app/hooks';
import { useMeQuery } from '../features/auth/authApi';
import { selectAuthStatus } from '../features/auth/authSlice';
import { usePermission } from '../lib/usePermission';
import { NoAccess } from './NoAccess';

/** Shows its routes only to a signed-in user; otherwise goes to sign-in and comes back after. */
export function RequireAuth() {
  const status = useAppSelector(selectAuthStatus);
  const location = useLocation();
  useMeQuery(undefined, { skip: status === 'signedOut' });

  if (status === 'unknown') {
    return (
      <Center h="100vh">
        <Loader />
      </Center>
    );
  }
  if (status === 'signedOut') {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  return <Outlet />;
}

/** Hides a page from roles without the permission. The API refuses them anyway. */
export function RequirePermission({
  permission,
  children,
}: {
  permission: Permission;
  children: ReactNode;
}) {
  return usePermission(permission) ? <>{children}</> : <NoAccess />;
}
