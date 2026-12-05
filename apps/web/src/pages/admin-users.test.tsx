/** A1 — Settings → Users (fake server; made-up people). */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { AdminUserDetail, AdminUserItem, AdminUserOptions, CurrentUser } from '@hr/shared';
import { baseHandlers, devEmployee, fakeApi, ok, renderApp } from '../test/render-app';

const U = '11111111-eeee-4111-8111-111111111111';
const M = '22222222-eeee-4111-8111-111111111111';
const M2 = '33333333-eeee-4111-8111-111111111111';
const D = '44444444-eeee-4111-8111-111111111111';
const admin: CurrentUser = {
  ...devEmployee,
  employeeCode: 'DEV-0001',
  fullName: 'Dev Admin',
  roles: ['EMPLOYEE', 'ADMIN'],
  permissions: [...devEmployee.permissions, 'admin.users'],
};
const options: AdminUserOptions = {
  roles: [
    { code: 'EMPLOYEE', name: 'Employee', adminOnly: false },
    { code: 'MANAGER', name: 'Manager', adminOnly: false },
    { code: 'HR', name: 'HR', adminOnly: false },
    { code: 'ADMIN', name: 'Administrator', adminOnly: true },
    { code: 'SUPER_ADMIN', name: 'Super Administrator', adminOnly: true },
  ],
  departments: [{ id: D, name: 'Engineering' }],
  designations: [],
  locations: [],
  managers: [
    { id: M, name: 'First Boss (E1)' },
    { id: M2, name: 'Second Boss (E2)' },
  ],
};
const item: AdminUserItem = {
  id: U,
  employeeCode: 'E100',
  fullName: 'Made Up Person',
  email: 'made.up@example.com',
  department: 'Engineering',
  designation: null,
  manager: 'First Boss',
  roles: ['EMPLOYEE', 'MANAGER'],
  isActive: true,
  microsoftLinked: true,
  lastLoginAt: null,
};
const detail: AdminUserDetail = {
  ...item,
  departmentId: D,
  designationId: null,
  locationId: null,
  managerId: M,
  updatedAt: '2026-12-05T06:00:00.000Z',
  directReports: 0,
  waitingApprovals: 0,
  managerHistory: [],
  canChangeAdminRoles: false,
  isSelf: false,
};

function show(path: string, user: CurrentUser = admin, extra: Parameters<typeof fakeApi>[0] = {}) {
  const queries: URLSearchParams[] = [];
  const api = fakeApi({
    ...baseHandlers(user),
    'GET /admin/users': ({ url }) => {
      queries.push(url.searchParams);
      return ok({ items: [item], total: 1, page: 1, pageSize: 25 });
    },
    'GET /admin/users/options': () => ok(options),
    [`GET /admin/users/${U}`]: () => ok(detail),
    ...extra,
  });
  const { router } = renderApp(path, { signedInAs: user.employeeCode });
  const sent = (method: string) =>
    api.calls.filter((c) => c.method === method).map((c) => ({ path: c.path, body: c.body }));
  return {
    router,
    sent,
    last: () => Object.fromEntries(queries.at(-1) ?? []),
    u: userEvent.setup(),
  };
}

describe('the users list', () => {
  it('in the menu for Admin; filters sent and kept in the address', async () => {
    const { u, last, router } = show('/admin/users');
    const row = (await screen.findByRole('link', { name: 'Made Up Person' })).closest('tr')!;
    expect(within(row).getByText('E100 · made.up@example.com')).toBeInTheDocument();
    expect(within(row).getByText('Manager')).toBeInTheDocument();
    expect(within(row).getByText('Never')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Users' })).toBeInTheDocument();
    await u.selectOptions(screen.getByLabelText('Role'), 'HR');
    await u.selectOptions(screen.getByLabelText('Status'), 'inactive');
    await waitFor(() => expect(last()).toMatchObject({ role: 'HR', status: 'inactive' }));
    expect(router.state.location.search).toContain('role=HR');
  });

  it('employees cannot open it', async () => {
    show('/admin/users', devEmployee);
    expect(await screen.findByText(/don.t have access|not allowed|no access/i)).toBeInTheDocument();
  });
});

describe('adding and editing', () => {
  it('add: checks first, then saves with Employee and the chosen roles, and opens the user', async () => {
    const { u, sent, router } = show('/admin/users/new', admin, {
      'POST /admin/users': () => ({ status: 201, body: { data: detail } }),
    });
    await u.click(await screen.findByRole('button', { name: 'Add user' }));
    expect(await screen.findByText('Write the employee code')).toBeInTheDocument();
    expect(screen.getByText('Write the full name')).toBeInTheDocument();
    expect(sent('POST')).toEqual([]);
    await u.type(screen.getByLabelText(/Employee code/), 'E100');
    await u.type(screen.getByLabelText(/Full name/), 'Made Up Person');
    await u.type(screen.getByLabelText(/Email/), 'Made.Up@Example.com');
    await u.selectOptions(screen.getByLabelText('Reporting manager'), M);
    await u.click(screen.getByRole('checkbox', { name: 'Manager' }));
    // Admin may not give Admin roles; Employee is always on.
    expect(screen.getByRole('checkbox', { name: 'Admin' })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'Employee' })).toBeChecked();
    await u.click(screen.getByRole('button', { name: 'Add user' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/admin/users/${U}`));
    expect(sent('POST')[0]!.body).toMatchObject({
      employeeCode: 'E100',
      email: 'Made.Up@Example.com',
      managerId: M,
      roles: ['EMPLOYEE', 'MANAGER'],
    });
  });

  it('edit: a Microsoft-linked email is fixed; a new manager asks for the reason; sent with updatedAt', async () => {
    const { u, sent } = show(`/admin/users/${U}`, admin, {
      [`PATCH /admin/users/${U}`]: () => ok(detail),
    });
    expect(await screen.findByRole('heading', { name: 'Made Up Person' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Email/)).toHaveAttribute('readonly');
    expect(screen.queryByLabelText(/Why the manager changes/)).toBeNull();
    await u.selectOptions(screen.getByLabelText('Reporting manager'), M2);
    await u.type(screen.getByLabelText(/Why the manager changes/), 'Team change');
    await u.click(screen.getByRole('checkbox', { name: 'May sign in (active)' }));
    await u.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(sent('PATCH')).toHaveLength(1));
    expect(sent('PATCH')[0]!.body).toMatchObject({
      managerId: M2,
      managerChangeReason: 'Team change',
      isActive: false,
      updatedAt: '2026-12-05T06:00:00.000Z',
      roles: ['EMPLOYEE', 'MANAGER'],
    });
  });

  it('yourself: no deactivating, no removing your own admin role', async () => {
    show(`/admin/users/${U}`, admin, {
      [`GET /admin/users/${U}`]: () =>
        ok({ ...detail, isSelf: true, roles: ['EMPLOYEE', 'ADMIN'], waitingApprovals: 2 }),
    });
    const active = await screen.findByRole('checkbox', { name: 'May sign in (active)' });
    expect(active).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'Admin' })).toBeDisabled();
    expect(screen.getByText('You cannot deactivate your own account.')).toBeInTheDocument();
    expect(screen.getByText(/2 requisitions wait for this person’s approval/)).toBeInTheDocument();
  });
});
