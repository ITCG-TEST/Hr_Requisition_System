/**
 * Route guards.
 *   <RequireAuth>            signed-out visitors are sent to /sign-in (and back afterwards)
 *   <RequirePermission p>    signed-in users without the permission see "no access"
 *
 * These only decide what the BROWSER shows. The API checks every request
 * itself (Level 5), so hiding a page is convenience, not security.
 */
import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import type { Permission } from '@hr/shared';
import { Spinner } from '../components/ui/display';
import { NoAccess } from '../pages/StatusPages';
import { useAuth } from './AuthProvider';

export function RequireAuth() {
  const { state } = useAuth();
  const location = useLocation();
  if (state.status === 'loading') return <Spinner label="Checking your sign-in…" />;
  if (state.status !== 'signedIn') {
    const returnTo = location.pathname + location.search;
    return <Navigate to={`/sign-in?returnTo=${encodeURIComponent(returnTo)}`} replace />;
  }
  return <Outlet />;
}

export function RequirePermission({
  permission,
  children,
}: {
  permission: Permission;
  children: ReactNode;
}) {
  const { can } = useAuth();
  return can(permission) ? children : <NoAccess />;
}
