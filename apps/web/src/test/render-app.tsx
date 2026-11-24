/**
 * Test helpers: a fake API (replaces `fetch`) and the real app rendered at a
 * chosen address, with the real routes, sign-in state and pages.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { vi } from 'vitest';
import type { CurrentUser, DevUserOption, Permission } from '@hr/shared';
import { createQueryClient, routes } from '../App';
import { AuthProvider } from '../auth/AuthProvider';

export interface FakeResponse {
  status?: number;
  body: unknown;
  /** A file instead of JSON. */
  file?: { content: string; headers: Record<string, string> };
}
type Handler = (request: { body: unknown; url: URL }) => FakeResponse | Promise<FakeResponse>;

/** Routes are "METHOD /path" (path without /api/v1 and without the query string). */
export function fakeApi(handlers: Record<string, Handler>) {
  const calls: { method: string; path: string; headers: Record<string, string>; body: unknown }[] =
    [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    const method = init?.method ?? 'GET';
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const body: unknown =
      init?.body instanceof FormData
        ? init.body
        : init?.body
          ? JSON.parse(String(init.body))
          : undefined;
    calls.push({ method, path, headers: (init?.headers ?? {}) as Record<string, string>, body });
    const handler = handlers[`${method} ${path}`];
    const result: FakeResponse = handler
      ? await handler({ body, url })
      : {
          status: 404,
          body: {
            error: { code: 'NOT_FOUND', message: `No fake for ${method} ${path}`, requestId: 't' },
          },
        };
    if (result.file) return new Response(result.file.content, { headers: result.file.headers });
    return new Response(JSON.stringify(result.body), {
      status: result.status ?? 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls };
}

export const ok = (data: unknown): FakeResponse => ({ body: { data } });
export const fail = (
  status: number,
  code: string,
  message: string,
  details?: unknown,
): FakeResponse => ({
  status,
  body: { error: { code, message, requestId: 'req-test-1', ...(details ? { details } : {}) } },
});

const EMPLOYEE_PERMISSIONS: Permission[] = [
  'referral.create',
  'referral.view_own',
  'requisition.create',
  'requisition.view_own',
  'vacancy.view_published',
];

export const devEmployee: CurrentUser = {
  id: '00000000-0000-4000-8000-000000000004',
  employeeCode: 'DEV-0004',
  fullName: 'Dev Employee',
  email: 'employee@dev.example.com',
  designation: 'Software Engineer',
  department: 'Engineering (DEV)',
  managerId: '00000000-0000-4000-8000-000000000003',
  roles: ['EMPLOYEE'],
  permissions: EMPLOYEE_PERMISSIONS,
};

export const devUsers: DevUserOption[] = [
  {
    employeeCode: 'DEV-0002',
    fullName: 'Dev HR',
    designation: 'HR Executive',
    roles: ['EMPLOYEE', 'HR'],
  },
  {
    employeeCode: 'DEV-0004',
    fullName: 'Dev Employee',
    designation: 'Software Engineer',
    roles: ['EMPLOYEE'],
  },
];

/** Handlers every page needs: dev mode, and (optionally) a signed-in user. */
export function baseHandlers(user: CurrentUser | null = devEmployee): Record<string, Handler> {
  return {
    'GET /auth/config': () => ok({ mode: 'dev' }),
    'GET /auth/dev-users': () => ok(devUsers),
    'GET /auth/me': () =>
      user ? ok(user) : fail(401, 'UNAUTHENTICATED', 'Please sign in to continue'),
  };
}

export function renderApp(path: string, options: { signedInAs?: string } = {}) {
  if (options.signedInAs) sessionStorage.setItem('hr.devUser', options.signedInAs);
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({
    queries: { ...queryClient.getDefaultOptions().queries, retry: false },
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </QueryClientProvider>,
  );
  return { ...view, router };
}
