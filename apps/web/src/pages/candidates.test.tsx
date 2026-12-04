/** D8 — Recruitment data and the candidate page (fake server; made-up people). */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type {
  CandidateDetail,
  CandidateFilterOptions,
  CandidateListItem,
  CandidateSummary,
  CurrentUser,
} from '@hr/shared';
import { baseHandlers, devEmployee, fail, fakeApi, ok, renderApp } from '../test/render-app';

const C1 = '11111111-cccc-4111-8111-111111111111';
const SRC = '22222222-cccc-4111-8111-111111111111';
const hr: CurrentUser = {
  ...devEmployee,
  employeeCode: 'DEV-0002',
  fullName: 'Dev HR',
  roles: ['EMPLOYEE', 'HR'],
  permissions: [
    ...devEmployee.permissions,
    'candidate.manage',
    'candidate.view_confidential',
    'candidate.export',
    'referral.manage',
    'import.manage',
  ],
};
const item: CandidateListItem = {
  id: C1,
  candidateNo: 'CAN-2026-0001',
  fullName: 'Made Up Person',
  phone: '9876500001',
  email: 'made.up@example.com',
  currentLocation: 'Pune',
  currentCompany: 'Acme',
  currentDesignation: 'Tester',
  origin: 'IMPORT',
  receivedDate: '2024-11-25',
  source: 'LinkedIn',
  domain: 'Testing',
  experienceBand: '2-5 years',
  applications: 2,
  latest: { job: 'QA Engineer', decision: 'JOINED' },
};
const summary: CandidateSummary = {
  total: 1816,
  newRecords: 6,
  imported: 1810,
  pendingVerification: 1569,
  verified: 240,
  duplicates: 7,
};
const options: CandidateFilterOptions = {
  sources: [
    { id: SRC, name: 'LinkedIn', hidden: false },
    { id: '33333333-cccc-4111-8111-111111111111', name: 'Old fair', hidden: true },
  ],
  domains: [],
  experienceBands: [],
};
const detail: CandidateDetail = {
  ...item,
  version: 1,
  qualification: 'B.E.',
  totalExperienceYears: 3,
  noticePeriodDays: 30,
  reasonForJobChange: null,
  linkedinUrl: null,
  createdBy: 'Dev HR',
  createdAt: '2026-12-01T06:00:00.000Z',
  salary: { current: 30000, expected: 40000, currency: 'INR', period: 'MONTH' },
  salaryHidden: false,
  applications: [
    {
      id: '44444444-cccc-4111-8111-111111111111',
      version: 1,
      canRecord: false,
      nextDecisions: [],
      canRecordJoining: false,
      requisition: null,
      isLegacy: true,
      jobRole: 'QA Engineer',
      legacyRequestRef: 'OLD-17',
      recruiter: 'Bhavika',
      source: 'LinkedIn',
      referralNo: null,
      fromImport: {
        batchId: '55555555-cccc-4111-8111-111111111111',
        fileName: 'old.xlsx',
        rowNumber: 9,
      },
      finalDecision: 'JOINED',
      createdAt: '2026-12-01T06:00:00.000Z',
      screenings: [{ status: 'SELECTED', screenedOn: '2024-11-26', by: null, remarks: 'Good' }],
      interviews: [
        {
          id: '88888888-cccc-4111-8111-111111111111',
          round: 1,
          at: '2024-11-28',
          timeUnknown: true,
          interviewer: 'Dev Manager',
          status: 'COMPLETED',
          result: 'SELECTED',
          remarks: null,
        },
      ],
      followUps: [],
      decisions: [],
      joining: {
        status: 'JOINED',
        joiningDate: '2024-12-16',
        dateUnknown: false,
        reason: null,
        remarks: null,
      },
    },
  ],
  referrals: [
    {
      id: '66666666-cccc-4111-8111-111111111111',
      referralNo: 'REF-2026-0009',
      referrer: 'Dev Employee',
      status: 'JOINED',
      createdAt: '2026-11-20T06:00:00.000Z',
    },
  ],
  importRows: [
    {
      id: '77777777-cccc-4111-8111-111111111111',
      batchId: '55555555-cccc-4111-8111-111111111111',
      fileName: 'old.xlsx',
      rowNumber: 9,
      status: 'APPROVED',
      verifiedBy: 'Dev HR',
      verifiedAt: '2026-12-01T06:00:00.000Z',
    },
  ],
  timeline: [
    {
      at: '2026-12-01T06:00:00.000Z',
      dateOnly: false,
      kind: 'created',
      text: 'Candidate CAN-2026-0001 created',
      by: 'Dev HR',
    },
  ],
};

function show(path: string, user: CurrentUser = hr, extra: Parameters<typeof fakeApi>[0] = {}) {
  const queries: URLSearchParams[] = [];
  const api = fakeApi({
    ...baseHandlers(user),
    'GET /candidates': ({ url }) => {
      queries.push(url.searchParams);
      return ok({ items: [item], total: 41, page: 1, pageSize: 20 });
    },
    'GET /candidates/summary': () => ok(summary),
    'GET /candidates/options': () => ok(options),
    [`GET /candidates/${C1}`]: () => ok(detail),
    ...extra,
  });
  const { router } = renderApp(path, { signedInAs: user.employeeCode });
  return {
    api,
    router,
    last: () => Object.fromEntries(queries.at(-1) ?? []),
    u: userEvent.setup(),
  };
}

describe('recruitment data', () => {
  it('six tiles, the candidates, and the menu item', async () => {
    show('/candidates');
    const tiles = await screen.findByRole('region', { name: 'Numbers' });
    await waitFor(() => expect(within(tiles).getByText('1,816')).toBeInTheDocument());
    expect(within(tiles).getByText('Waiting for verification')).toBeInTheDocument();
    const row = (await screen.findByRole('link', { name: 'Made Up Person' })).closest('tr')!;
    expect(within(row).getByText('CAN-2026-0001 · Old data')).toBeInTheDocument();
    expect(within(row).getByText('Joined')).toBeInTheDocument();
    expect(within(row).getByText('2 applications')).toBeInTheDocument();
    expect(screen.getByText('41 candidates · page 1 of 3')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Recruitment data' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export to Excel' })).toBeEnabled();
  });

  it('filters are sent and kept in the address; hidden list entries are marked', async () => {
    const { u, router, last } = show('/candidates');
    await screen.findByRole('link', { name: 'Made Up Person' });
    expect(screen.getByRole('option', { name: 'Old fair (hidden)' })).toBeInTheDocument();
    await u.selectOptions(screen.getByLabelText('Source'), SRC);
    await u.selectOptions(screen.getByLabelText('Decision'), 'JOINED');
    await waitFor(() =>
      expect(last()).toMatchObject({ sourceId: SRC, finalDecision: 'JOINED', pageSize: '20' }),
    );
    expect(router.state.location.search).toContain('finalDecision=JOINED');
    await u.type(screen.getByLabelText('Search'), 'made{Enter}');
    await waitFor(() => expect(last()).toMatchObject({ search: 'made', sourceId: SRC }));
  });

  it('no export button without the export right', async () => {
    show('/candidates', {
      ...hr,
      permissions: hr.permissions.filter((p) => p !== 'candidate.export'),
    });
    await screen.findByRole('link', { name: 'Made Up Person' });
    expect(screen.queryByRole('button', { name: 'Export to Excel' })).toBeNull();
  });

  it('employees cannot open it', async () => {
    show('/candidates', devEmployee);
    expect(await screen.findByText(/don.t have access|not allowed|no access/i)).toBeInTheDocument();
  });
});

describe('one candidate', () => {
  it('details, salary, the application with its steps, referral, old data row and timeline', async () => {
    show(`/candidates/${C1}`);
    expect(await screen.findByRole('heading', { name: 'Made Up Person' })).toBeInTheDocument();
    expect(screen.getByText('3 years · 2-5 years')).toBeInTheDocument();
    expect(screen.getByText('₹30,000 → ₹40,000 a month')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /QA Engineer/ })).toBeInTheDocument();
    expect(screen.getByText('Round 1: Selected')).toBeInTheDocument();
    expect(screen.getByText('28 Nov 2024 · Dev Manager')).toBeInTheDocument();
    expect(screen.getByText('16 Dec 2024')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'REF-2026-0009' })).toHaveAttribute(
      'href',
      '/referrals/manage/66666666-cccc-4111-8111-111111111111',
    );
    expect(screen.getByRole('link', { name: 'old.xlsx' })).toBeInTheDocument();
    expect(screen.getByText('Candidate CAN-2026-0001 created')).toBeInTheDocument();
  });

  it('salary hidden for HR without access to salaries', async () => {
    show(`/candidates/${C1}`, hr, {
      [`GET /candidates/${C1}`]: () => ok({ ...detail, salary: null, salaryHidden: true }),
    });
    expect(
      await screen.findByText('Recorded; only HR with access to salaries sees it'),
    ).toBeInTheDocument();
  });

  it('an unknown candidate shows the not-found page', async () => {
    show(`/candidates/${C1}`, hr, {
      [`GET /candidates/${C1}`]: () => fail(404, 'NOT_FOUND', 'Candidate not found'),
    });
    expect(
      await screen.findByRole('heading', { name: /not found|can.t find/i }),
    ).toBeInTheDocument();
  });
});
