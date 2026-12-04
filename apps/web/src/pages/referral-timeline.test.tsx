/** R7 — the referral timeline page (fake server; made-up people). */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { CurrentUser, ReferralTimelineItem } from '@hr/shared';
import { baseHandlers, devEmployee, fakeApi, ok, renderApp } from '../test/render-app';

const hr: CurrentUser = {
  ...devEmployee,
  employeeCode: 'DEV-0002',
  fullName: 'Dev HR',
  roles: ['EMPLOYEE', 'HR'],
  permissions: [...devEmployee.permissions, 'referral.manage', 'referral.view_timeline'],
};
const admin: CurrentUser = {
  ...devEmployee,
  employeeCode: 'DEV-0001',
  fullName: 'Dev Admin',
  roles: ['EMPLOYEE', 'ADMIN'],
  permissions: [...devEmployee.permissions, 'admin.users', 'referral.view_timeline'],
};
const hired: ReferralTimelineItem = {
  id: '55555555-aaaa-4111-8111-111111111111',
  referralNo: 'REF-2026-0011',
  candidateName: 'Made Up Hired',
  position: 'Data Analyst',
  requestNo: 'HR-2026-0004',
  category: 'ACTIVE_VACANCY',
  status: 'JOINED',
  referrerName: 'Dev Employee',
  timeline: {
    stages: {
      SUBMITTED: '2026-11-01T06:00:00.000Z',
      HR_REVIEW: '2026-11-02T06:00:00.000Z',
      SHORTLISTED: '2026-11-03T06:00:00.000Z',
      INTERVIEW: '2026-11-05T06:00:00.000Z',
      SELECTED: '2026-11-10T06:00:00.000Z',
    },
    closed: { at: '2026-11-20T06:00:00.000Z', result: 'HIRED', atStage: 'SELECTED' },
    days: 19,
  },
};
const open: ReferralTimelineItem = {
  ...hired,
  id: '66666666-aaaa-4111-8111-111111111111',
  referralNo: 'REF-2026-0012',
  candidateName: 'Made Up Open',
  position: null,
  requestNo: null,
  status: 'HR_REVIEW',
  timeline: {
    stages: { ...hired.timeline.stages, SHORTLISTED: null, INTERVIEW: null, SELECTED: null },
    closed: null,
    days: 3,
  },
};

function show(user: CurrentUser, path = '/referrals/timeline') {
  const queries: URLSearchParams[] = [];
  const api = fakeApi({
    ...baseHandlers(user),
    'GET /referrals/timeline': ({ url }) => {
      queries.push(url.searchParams);
      return ok({ items: [hired, open], total: 2, page: 1, pageSize: 20 });
    },
    'GET /referrals/manage': () => ok({ items: [], total: 0, page: 1, pageSize: 1 }),
  });
  const { router } = renderApp(path, { signedInAs: user.employeeCode });
  return {
    api,
    router,
    last: () => Object.fromEntries(queries.at(-1) ?? []),
    u: userEvent.setup(),
  };
}

describe('referral timeline', () => {
  it('HR: every stage date, the closed date with its result, the days; link to the referral', async () => {
    show(hr);
    const row = (await screen.findByText('Made Up Hired')).closest('tr')!;
    expect(within(row).getByText('10 Nov 2026')).toBeInTheDocument();
    expect(within(row).getByText('20 Nov 2026')).toBeInTheDocument();
    expect(within(row).getByText('Hired')).toBeInTheDocument();
    expect(within(row).getByText('took 19 days')).toBeInTheDocument();
    expect(within(row).getByRole('link', { name: 'REF-2026-0011' })).toHaveAttribute(
      'href',
      `/referrals/manage/${hired.id}`,
    );
    const other = screen.getByText('Made Up Open').closest('tr')!;
    expect(within(other).getByText('Open')).toBeInTheDocument();
    expect(within(other).getByText('open 3 days')).toBeInTheDocument();
    expect(within(other).getAllByLabelText('not reached')).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Export to Excel' })).toBeEnabled();
    expect(screen.getByRole('link', { name: 'Referral timeline' })).toBeInTheDocument();
  });

  it('filters are sent and kept in the address', async () => {
    const { u, router, last } = show(hr);
    await screen.findByText('Made Up Hired');
    await u.selectOptions(screen.getByLabelText('Result'), 'HIRED');
    await waitFor(() => expect(last()).toMatchObject({ result: 'HIRED' }));
    await u.type(screen.getByLabelText('Closed from'), '2026-11-01');
    await waitFor(() => expect(last()).toMatchObject({ closedFrom: '2026-11-01' }));
    expect(router.state.location.search).toContain('result=HIRED');
  });

  it('Admin: sees the dates, but no links, no export and no referral management', async () => {
    show(admin);
    await screen.findByText('Made Up Hired');
    expect(screen.queryByRole('link', { name: 'REF-2026-0011' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Export to Excel' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Manage referrals' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Referral timeline' })).toBeInTheDocument();
  });

  it('an employee cannot open it', async () => {
    show(devEmployee);
    expect(await screen.findByText(/don.t have access|not allowed|no access/i)).toBeInTheDocument();
  });
});
