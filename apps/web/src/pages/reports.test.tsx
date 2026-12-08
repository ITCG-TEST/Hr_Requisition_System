/** R1 — the Reports page (fake server; made-up numbers). */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { CurrentUser, ReportSummary } from '@hr/shared';
import { baseHandlers, devEmployee, fakeApi, fail, ok, renderApp } from '../test/render-app';
import { periodPresets } from './ReportsPage';

const hr: CurrentUser = {
  ...devEmployee,
  employeeCode: 'DEV-0002',
  fullName: 'Dev HR',
  roles: ['EMPLOYEE', 'HR'],
  permissions: [...devEmployee.permissions, 'report.view', 'report.export'],
};
const viewer: CurrentUser = { ...hr, permissions: [...devEmployee.permissions, 'report.view'] };
const none = { count: 0, median: null, average: null, fastest: null, slowest: null };
const summary: ReportSummary = {
  period: { from: '2026-01-01', to: '2026-12-08' },
  department: null,
  includesOld: true,
  requisitions: {
    raised: 12,
    byStage: {
      WITH_MANAGER: 2,
      CHANGES_REQUESTED: 0,
      WITH_HR: 1,
      APPROVED: 7,
      REJECTED: 1,
      CANCELLED: 1,
    },
    positions: { requested: 15, filled: 6, cancelled: 1, open: 8 },
    daysToManager: { count: 10, median: 1.5, average: 2, fastest: 0, slowest: 7 },
    daysToApproval: none,
    byDepartment: [
      { name: 'Engineering', raised: 9, approved: 6, positions: 12, filled: 5, open: 7 },
    ],
  },
  applications: {
    total: 40,
    funnel: { APPLIED: 40, SCREENED: 30, INTERVIEWED: 18, OFFERED: 8, JOINED: 6 },
    outcomes: [{ name: 'Joined', count: 6 }],
    sources: [{ name: 'LinkedIn', applications: 25, joined: 4 }],
    notJoiningReasons: [],
    recruiters: [{ name: 'Made Up Recruiter', applications: 40, joined: 6 }],
  },
  timeToHire: {
    fromApplication: { count: 6, median: 31, average: 33.5, fastest: 20, slowest: 52 },
    fromApproval: none,
  },
  referrals: { submitted: 5, byStatus: [{ name: 'Joined', count: 2 }], joined: 2 },
  departments: [{ id: '11111111-aaaa-4111-8111-111111111111', name: 'Engineering' }],
};

function show(user: CurrentUser, path = '/reports', answer = () => ok(summary)) {
  const queries: URLSearchParams[] = [];
  fakeApi({
    ...baseHandlers(user),
    'GET /reports': ({ url }) => {
      queries.push(url.searchParams);
      return answer();
    },
  });
  const { router } = renderApp(path, { signedInAs: user.employeeCode });
  return {
    router,
    queries,
    last: () => Object.fromEntries(queries.at(-1) ?? []),
    u: userEvent.setup(),
  };
}

describe('reports page', () => {
  it('opens on this year and shows the headline numbers, each part and the menu entry', async () => {
    const { last } = show(hr);
    expect(await screen.findByRole('heading', { name: 'Hiring funnel' })).toBeInTheDocument();
    const year = periodPresets().find((p) => p.key === 'year')!;
    expect(last()).toMatchObject({ from: year.from, to: year.to });
    expect(screen.getByLabelText('Period')).toHaveDisplayValue('This year');

    const headline = screen.getByRole('region', { name: 'Headline numbers' });
    expect(within(headline).getByText('Requisitions raised').nextSibling).toHaveTextContent('12');
    expect(within(headline).getByText('Median days to hire').nextSibling).toHaveTextContent('31');

    const funnel = screen.getByRole('table', { name: 'Hiring funnel' });
    const offered = within(funnel).getByRole('rowheader', { name: 'Offered' }).closest('tr')!;
    expect(offered).toHaveTextContent('8');
    expect(offered).toHaveTextContent('20%');

    expect(screen.getByText('Raised to the manager’s decision:').closest('p')).toHaveTextContent(
      'median 1.5 days, average 2 days (fastest 0 days, slowest 7 days; 10 counted)',
    );
    expect(screen.getAllByText('nothing to measure yet')).toHaveLength(2);
    expect(
      screen.getByText('Why candidates did not join').closest('div')!.parentElement,
    ).toHaveTextContent('Nothing in this period.');
    expect(screen.getByRole('link', { name: 'Reports' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export to Excel' })).toBeEnabled();
  });

  it('filters scope everything and stay in the address; all time sends no dates', async () => {
    const { u, router, last } = show(hr);
    await screen.findByRole('heading', { name: 'Hiring funnel' });
    await u.selectOptions(screen.getByLabelText('Department'), 'Engineering');
    await waitFor(() =>
      expect(last()).toMatchObject({ departmentId: '11111111-aaaa-4111-8111-111111111111' }),
    );
    await u.click(screen.getByLabelText('Include old imported records'));
    await waitFor(() => expect(last()).toMatchObject({ old: 'false' }));
    await u.selectOptions(screen.getByLabelText('Period'), 'All time');
    await waitFor(() => expect(last()).toMatchObject({ from: '', to: '' }));
    expect(router.state.location.search).toContain('old=false');
    expect(router.state.location.search).toContain('departmentId=');
  });

  it('an end date before the start: says so and loads nothing', async () => {
    const { queries } = show(hr, '/reports?from=2026-12-10&to=2026-01-01');
    expect(await screen.findByText('The end date is before the start date')).toBeInTheDocument();
    expect(screen.getByLabelText('From')).toHaveValue('2026-12-10');
    expect(queries).toHaveLength(0);
  });

  it('without report.export there is no Excel button', async () => {
    show(viewer);
    await screen.findByRole('heading', { name: 'Hiring funnel' });
    expect(screen.queryByRole('button', { name: 'Export to Excel' })).toBeNull();
  });

  it('a server problem is shown', async () => {
    show(hr, '/reports', () => fail(500, 'INTERNAL_ERROR', 'Something went wrong'));
    expect(await screen.findByText(/Could not load the report/)).toBeInTheDocument();
  });

  it('an employee cannot open it and has no menu entry', async () => {
    show(devEmployee);
    expect(await screen.findByText(/don.t have access|not allowed|no access/i)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Reports' })).toBeNull();
  });

  it('period presets follow the calendar', () => {
    const p = Object.fromEntries(periodPresets('2026-02-15').map((x) => [x.key, x]));
    expect(p['month']).toMatchObject({ from: '2026-02-01', to: '2026-02-15' });
    expect(p['3months']).toMatchObject({ from: '2025-12-01', to: '2026-02-15' });
    expect(p['lastyear']).toMatchObject({ from: '2025-01-01', to: '2025-12-31' });
  });
});
