/** A4 — Audit log screen (fake server). */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { AuditEntry, AuditOptions, CurrentUser } from '@hr/shared';
import { baseHandlers, devEmployee, fakeApi, ok, renderApp } from '../test/render-app';

const admin: CurrentUser = {
  ...devEmployee,
  employeeCode: 'DEV-0001',
  permissions: [...devEmployee.permissions, 'audit.view'],
};
const entry = (extra: Partial<AuditEntry>): AuditEntry => ({
  id: crypto.randomUUID(),
  at: '2026-12-08T06:00:00.000Z',
  actor: 'Dev Admin',
  action: 'user.updated',
  entityType: 'user',
  entityId: null,
  outcome: 'SUCCESS',
  ipAddress: '127.0.0.1',
  details: { fullName: { from: 'A', to: 'B' } },
  detailsHidden: false,
  ...extra,
});
const options: AuditOptions = {
  areas: [
    { area: 'user', actions: ['user.created', 'user.updated'] },
    { area: 'candidate', actions: ['candidate.created'] },
  ],
};

function show(user: CurrentUser = admin) {
  const queries: URLSearchParams[] = [];
  fakeApi({
    ...baseHandlers(user),
    'GET /admin/audit': ({ url }) => {
      queries.push(url.searchParams);
      return ok({
        items: [
          entry({}),
          entry({
            action: 'candidate.created',
            entityType: 'candidate',
            details: null,
            detailsHidden: true,
          }),
          entry({
            action: 'auth.access_denied',
            entityType: 'route',
            outcome: 'DENIED',
            actor: null,
            details: null,
          }),
        ],
        total: 3,
        page: 1,
        pageSize: 50,
      });
    },
    'GET /admin/audit/options': () => ok(options),
  });
  const { router } = renderApp('/admin/audit', { signedInAs: user.employeeCode });
  return { router, last: () => Object.fromEntries(queries.at(-1) ?? []), u: userEvent.setup() };
}

describe('audit log', () => {
  it('who, what, result; details only for admin areas', async () => {
    show();
    const rows = within(await screen.findByRole('region', { name: 'Audit entries' })).getAllByRole(
      'row',
    );
    expect(rows).toHaveLength(4);
    expect(within(rows[1]!).getByText('user · updated')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Show')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('Hidden (HR data)')).toBeInTheDocument();
    expect(within(rows[3]!).getByText('Refused')).toBeInTheDocument();
    expect(within(rows[3]!).getByText('The system')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Audit log' })).toBeInTheDocument();
  });

  it('filters are sent and kept in the address', async () => {
    const { u, last, router } = show();
    await screen.findByRole('region', { name: 'Audit entries' });
    await waitFor(() =>
      expect(screen.getByRole('option', { name: 'All users' })).toBeInTheDocument(),
    );
    await u.selectOptions(screen.getByLabelText('What'), 'user');
    await u.selectOptions(screen.getByLabelText('Result'), 'DENIED');
    await u.type(screen.getByLabelText('Who'), 'Dev{Enter}');
    await waitFor(() =>
      expect(last()).toMatchObject({ action: 'user', outcome: 'DENIED', actor: 'Dev' }),
    );
    expect(router.state.location.search).toContain('outcome=DENIED');
  });

  it('employees cannot open it', async () => {
    show(devEmployee);
    expect(await screen.findByText(/don.t have access|not allowed|no access/i)).toBeInTheDocument();
  });
});
