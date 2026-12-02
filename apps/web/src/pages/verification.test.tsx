/** D6 — the verification screens (fake server; made-up people). */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type {
  CurrentUser,
  ImportRowDetail,
  MappedRow,
  VerificationItem,
  WordField,
  WordOption,
} from '@hr/shared';
import { baseHandlers, devEmployee, fail, fakeApi, ok, renderApp } from '../test/render-app';

type Handlers = Parameters<typeof fakeApi>[0];
const hr: CurrentUser = {
  ...devEmployee,
  fullName: 'Dev HR',
  permissions: [
    ...devEmployee.permissions,
    'import.manage',
    'candidate.manage',
    'candidate.view_confidential',
  ],
};
const BATCH = '11111111-aaaa-4111-8111-111111111111';
const ROW = '22222222-aaaa-4111-8111-111111111111';
const ROW2 = '22222222-bbbb-4111-8111-111111111111';
const CAN = '33333333-aaaa-4111-8111-111111111111';
const SOURCE = '44444444-aaaa-4111-8111-111111111111';

const item = (extra: Partial<VerificationItem> = {}): VerificationItem => ({
  id: ROW,
  batchId: BATCH,
  fileName: 'old data.xlsx',
  rowNumber: 4,
  version: 3,
  fullName: 'Made Up One',
  phone: '9876500001',
  email: null,
  jobRole: 'Tester',
  receivedDate: '2024-11-25',
  action: 'CREATE',
  possibleDuplicate: false,
  sameAsRow: null,
  status: 'PENDING',
  verifiedBy: null,
  verifiedAt: null,
  remarks: null,
  candidate: null,
  ...extra,
});
const mapped: MappedRow = {
  receivedDate: '2024-11-25',
  fullName: 'Made Up One',
  sourceId: SOURCE,
  recruiterName: null,
  phone: '9876500001',
  email: null,
  currentLocation: 'Pune',
  jobRole: 'Tester',
  domainId: null,
  experienceBandId: null,
  experienceYears: null,
  currentCompany: 'Old Co',
  currentDesignation: null,
  qualification: null,
  currentSalary: 20000,
  expectedSalary: 25000,
  salaryPeriod: 'MONTH',
  noticePeriodDays: 30,
  reasonForJobChange: null,
  screeningStatus: 'SELECTED',
  screeningRemarks: null,
  interviews: [
    { round: 1, date: '2024-11-28', interviewer: 'Ravi', result: 'SELECTED', remarks: null },
  ],
  lastContacted: null,
  contactedBy: null,
  finalDecision: 'IN_PROGRESS',
  joiningDate: null,
  linkedinUrl: null,
  requestId: null,
};
const existing = {
  kind: 'candidate' as const,
  id: CAN,
  reference: 'CAN-2026-0002',
  name: 'Made Up One',
  phone: '9876500001',
  email: null,
  status: null,
  matchedOn: ['phone' as const],
};
const detail = (extra: Partial<ImportRowDetail> = {}): ImportRowDetail => ({
  id: ROW,
  rowNumber: 4,
  version: 3,
  source: [],
  mapped,
  issues: [],
  possibleDuplicate: false,
  action: 'CREATE',
  linkCandidate: null,
  corrections: {},
  decided: false,
  sameAs: null,
  verification: { status: 'PENDING', by: null, at: null, remarks: null, candidate: null },
  matches: [],
  ...extra,
});
const options: Record<WordField, WordOption[]> = {
  source: [{ value: SOURCE, label: 'LinkedIn' }],
  domain: [],
  experienceBand: [],
  screening: [{ value: 'SELECTED', label: 'Selected' }],
  interviewResult: [{ value: 'SELECTED', label: 'Selected' }],
  finalDecision: [{ value: 'IN_PROGRESS', label: 'In progress' }],
};
const page = (items: VerificationItem[]) =>
  ok({ items, total: items.length, page: 1, pageSize: 20 });

function open(path: string, handlers: Handlers = {}, user: CurrentUser = hr) {
  const api = fakeApi({
    ...baseHandlers(user),
    'GET /imports/options': () => ok(options),
    'GET /verification': () => page([item()]),
    [`GET /verification/${ROW}`]: () => ok(detail()),
    ...handlers,
  });
  const { router } = renderApp(path, { signedInAs: 'DEV-0002' });
  const sent = (method = 'POST') =>
    api.calls.filter((c) => c.method === method).map((c) => ({ path: c.path, body: c.body }));
  const asked = () =>
    api.calls.filter((c) => c.path === '/verification' && c.method === 'GET').map((c) => c.path);
  return { api, router, sent, asked, user: userEvent.setup() };
}
const openRow = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(
    await screen.findByRole('button', { name: 'Open Made Up One (row 4 of old data.xlsx)' }),
  );
  return screen.findByRole('region', { name: 'Row to verify' });
};

// ---------------------------------------------------------------------------
describe('who sees it', () => {
  it('HR has "Verification" in the menu, with the number waiting', async () => {
    open('/verification', {
      'GET /verification': ({ url }) =>
        url.searchParams.get('pageSize') === '1'
          ? ok({ items: [item()], total: 7, page: 1, pageSize: 1 })
          : page([item()]),
    });
    const link = await screen.findByRole('link', { name: /Verification/ });
    await waitFor(() => expect(link).toHaveTextContent('7'));
    expect(await screen.findByRole('heading', { name: 'Verification', level: 1 })).toBeVisible();
  });

  it.each([
    ['an employee', devEmployee],
    [
      'imports without candidate access',
      { ...hr, permissions: [...devEmployee.permissions, 'import.manage'] },
    ],
  ] as [string, CurrentUser][])('%s: no menu item, no access, nothing asked', async (_, who) => {
    const { api } = open('/verification', {}, who);
    expect(await screen.findByText('You don’t have access to this page')).toBeVisible();
    expect(screen.queryByRole('link', { name: /Verification/ })).toBeNull();
    expect(api.calls.some((c) => c.path.startsWith('/verification'))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
describe('the list', () => {
  it('asks for waiting rows; tabs, search and the file filter change the request', async () => {
    const urls: URLSearchParams[] = [];
    const { user } = open(`/verification?batch=${BATCH}`, {
      'GET /verification': ({ url }) => {
        if (url.searchParams.get('pageSize') !== '1') urls.push(url.searchParams);
        return page([item()]);
      },
    });
    expect(await screen.findByText('Only rows of')).toBeVisible();
    expect(await screen.findByText('old data.xlsx', { selector: 'strong' })).toBeVisible();
    expect(urls.at(-1)?.get('status')).toBe('PENDING');
    expect(urls.at(-1)?.get('batchId')).toBe(BATCH);

    await user.type(screen.getByLabelText('Search name, phone or email'), ' 98765 ');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(urls.at(-1)?.get('search')).toBe('98765'));

    await user.click(screen.getByRole('button', { name: 'Show every file' }));
    await waitFor(() => expect(urls.at(-1)?.has('batchId')).toBe(false));
    await user.click(screen.getByRole('button', { name: 'Rejected' }));
    await waitFor(() => expect(urls.at(-1)?.get('status')).toBe('REJECTED'));
  });

  it('decided rows show the candidate and who decided', async () => {
    open('/verification?status=APPROVED', {
      'GET /verification': () =>
        page([
          item({
            status: 'APPROVED',
            verifiedBy: 'Dev HR',
            verifiedAt: '2026-11-30T06:00:00.000Z',
            candidate: { id: CAN, candidateNo: 'CAN-2026-0005', fullName: 'Made Up One' },
          }),
        ]),
    });
    const table = await screen.findByRole('table');
    expect(within(table).getByText('CAN-2026-0005')).toBeVisible();
    expect(within(table).getByText(/Dev HR, 30 Nov 2026/)).toBeVisible();
    expect(within(table).queryByRole('checkbox')).toBeNull();
  });

  it('nothing waiting: says so', async () => {
    open('/verification', { 'GET /verification': () => page([]) });
    expect(await screen.findByText('Nothing waits for verification.')).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
describe('one row', () => {
  it('shows what the file says in words, and approves a new person', async () => {
    const { user, sent } = open('/verification', {
      [`POST /verification/${ROW}`]: () => ok({ status: 'APPROVED', candidateNo: 'CAN-2026-0005' }),
    });
    const panel = await openRow(user);
    expect(await within(panel).findByText('LinkedIn')).toBeVisible();
    expect(within(panel).getByText('₹20,000 per month')).toBeVisible();
    expect(within(panel).getByText('28 Nov 2024 · Ravi · Selected')).toBeVisible();
    expect(within(panel).getByRole('radio', { name: /^Approve/ })).toBeChecked();
    expect(within(panel).getByRole('radio', { name: /^Link/ })).toBeDisabled();

    await user.click(within(panel).getByRole('button', { name: 'Approve row' }));
    expect(
      await within(panel).findByText('Approved: candidate CAN-2026-0005 was created.'),
    ).toBeVisible();
    expect(sent()).toEqual([
      {
        path: `/verification/${ROW}`,
        body: { version: 3, decision: 'APPROVE', confirmNewPerson: false },
      },
    ]);
  });

  it('a possible duplicate: approving needs "a different person"', async () => {
    const { user, sent } = open('/verification', {
      [`GET /verification/${ROW}`]: () =>
        ok(detail({ possibleDuplicate: true, matches: [existing] })),
      [`POST /verification/${ROW}`]: () => ok({ status: 'APPROVED', candidateNo: 'CAN-2026-0006' }),
    });
    const panel = await openRow(user);
    // Nothing chosen for HR when someone may already be known.
    const approve = await within(panel).findByRole('radio', { name: /^Approve/ });
    expect(approve).not.toBeChecked();
    await user.click(approve);
    await user.click(within(panel).getByRole('button', { name: 'Approve row' }));
    expect(await within(panel).findByText(/Tick that this is a different person/)).toBeVisible();
    expect(sent()).toEqual([]);

    await user.click(within(panel).getByRole('checkbox', { name: /this is a different person/ }));
    await user.click(within(panel).getByRole('button', { name: 'Approve row' }));
    await within(panel).findByText('Approved: candidate CAN-2026-0006 was created.');
    expect(sent()[0]!.body).toMatchObject({ decision: 'APPROVE', confirmNewPerson: true });
  });

  it('the server finds a known person after all: asks for the tick', async () => {
    const { user } = open('/verification', {
      [`POST /verification/${ROW}`]: () =>
        fail(
          409,
          'DUPLICATE_WARNING',
          'A candidate with this phone or email already exists (CAN-2026-0002).',
        ),
    });
    const panel = await openRow(user);
    await user.click(await within(panel).findByRole('button', { name: 'Approve row' }));
    expect(await within(panel).findByText(/already exists \(CAN-2026-0002\)/)).toBeVisible();
    expect(
      within(panel).getByRole('checkbox', { name: /this is a different person/ }),
    ).not.toBeChecked();
  });

  it('linking: the prepared candidate is chosen; empty fields can be filled', async () => {
    const { user, sent } = open('/verification', {
      [`GET /verification/${ROW}`]: () =>
        ok(
          detail({
            possibleDuplicate: true,
            action: 'LINK',
            decided: true,
            linkCandidate: { id: CAN, candidateNo: 'CAN-2026-0002', fullName: 'Made Up One' },
            matches: [existing],
          }),
        ),
      [`POST /verification/${ROW}`]: () =>
        ok({ status: 'DUPLICATE_LINKED', candidateNo: 'CAN-2026-0002' }),
    });
    const panel = await openRow(user);
    expect(await within(panel).findByRole('radio', { name: /^Link to an existing/ })).toBeChecked();
    expect(within(panel).getByRole('radio', { name: /CAN-2026-0002/ })).toBeChecked();
    await user.click(within(panel).getByRole('checkbox', { name: /Location: Pune/ }));
    await user.click(
      within(panel).getByRole('checkbox', {
        name: /Salary: current ₹20,000, expected ₹25,000 per month/,
      }),
    );
    await user.click(within(panel).getByRole('button', { name: 'Link row' }));
    expect(await within(panel).findByText('Linked to candidate CAN-2026-0002.')).toBeVisible();
    expect(sent()[0]!.body).toEqual({
      version: 3,
      decision: 'LINK',
      candidateId: CAN,
      copyEmpty: ['currentLocation', 'salary'],
    });
  });

  it('rejecting needs a reason', async () => {
    const { user, sent } = open('/verification', {
      [`POST /verification/${ROW}`]: () => ok({ status: 'REJECTED', candidateNo: null }),
    });
    const panel = await openRow(user);
    await user.click(await within(panel).findByRole('radio', { name: /^Reject/ }));
    await user.click(within(panel).getByRole('button', { name: 'Reject row' }));
    expect(await within(panel).findByText('Please say why')).toBeVisible();
    expect(sent()).toEqual([]);
    await user.type(within(panel).getByLabelText(/Reason/), 'Test entry, not a real person');
    await user.click(within(panel).getByRole('button', { name: 'Reject row' }));
    await within(panel).findByText('Rejected.');
    expect(sent()[0]!.body).toEqual({
      version: 3,
      decision: 'REJECT',
      remarks: 'Test entry, not a real person',
    });
  });

  it('a row with problems: only rejecting; correcting is on the import page', async () => {
    const { user } = open('/verification', {
      [`GET /verification/${ROW}`]: () =>
        ok(
          detail({
            issues: [{ field: 'phone', severity: 'error', message: 'Not one phone number' }],
          }),
        ),
    });
    const panel = await openRow(user);
    expect(await within(panel).findByRole('radio', { name: /^Approve/ })).toBeDisabled();
    expect(within(panel).getByRole('radio', { name: /^Reject/ })).toBeEnabled();
    expect(
      within(panel).getByRole('link', { name: 'correct the row on its import page' }),
    ).toHaveAttribute('href', `/imports/${BATCH}`);
  });

  it('someone else decided first: says so and shows the row as it is now', async () => {
    let now = detail();
    const { user } = open('/verification', {
      [`GET /verification/${ROW}`]: () => ok(now),
      [`POST /verification/${ROW}`]: () => {
        now = detail({
          version: 4,
          verification: {
            status: 'REJECTED',
            by: 'Other HR',
            at: '2026-11-30T06:00:00.000Z',
            remarks: 'Duplicate entry',
            candidate: null,
          },
        });
        return fail(409, 'CONFLICT', 'This row is already verified.');
      },
    });
    const panel = await openRow(user);
    await user.click(await within(panel).findByRole('button', { name: 'Approve row' }));
    expect(await within(panel).findByText(/by Other HR/)).toBeVisible();
    expect(within(panel).getByText('“Duplicate entry”')).toBeVisible();
    expect(within(panel).queryByRole('button', { name: 'Approve row' })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
describe('several at once', () => {
  const two = () =>
    page([item(), item({ id: ROW2, rowNumber: 5, version: 1, fullName: 'Made Up Two' })]);

  it('approves the chosen rows and lists those that could not be', async () => {
    const { user, sent } = open('/verification', {
      'GET /verification': two,
      'POST /verification/bulk': () =>
        ok([
          {
            id: ROW,
            ok: false,
            message: 'A candidate with this phone or email already exists (CAN-2026-0002).',
          },
          { id: ROW2, ok: true, status: 'APPROVED', candidateNo: 'CAN-2026-0007' },
        ]),
    });
    await user.click(
      await screen.findByRole('checkbox', { name: 'Choose every row on this page' }),
    );
    const bar = screen.getByRole('region', { name: 'Chosen rows' });
    expect(within(bar).getByText('2 rows chosen')).toBeVisible();
    await user.click(within(bar).getByRole('button', { name: 'Approve chosen' }));
    await user.click(within(bar).getByRole('button', { name: 'Approve 2 rows' }));
    expect(await screen.findByText('1 row decided, 1 not')).toBeVisible();
    expect(
      screen.getByText(/Made Up One \(row 4 of old data.xlsx\): A candidate with this phone/),
    ).toBeVisible();
    expect(sent()).toEqual([
      {
        path: '/verification/bulk',
        body: {
          decision: 'APPROVE',
          rows: [
            { id: ROW, version: 3 },
            { id: ROW2, version: 1 },
          ],
        },
      },
    ]);
  });

  it('rejecting several needs a reason', async () => {
    const { user, sent } = open('/verification', {
      'GET /verification': two,
      'POST /verification/bulk': () =>
        ok([{ id: ROW2, ok: true, status: 'REJECTED', candidateNo: null }]),
    });
    await user.click(await screen.findByRole('checkbox', { name: /Choose Made Up Two/ }));
    const bar = screen.getByRole('region', { name: 'Chosen rows' });
    await user.click(within(bar).getByRole('button', { name: 'Reject chosen' }));
    await user.click(within(bar).getByRole('button', { name: 'Reject 1 row' }));
    expect(await within(bar).findByText('Please say why')).toBeVisible();
    expect(sent()).toEqual([]);
    await user.type(within(bar).getByLabelText(/Reason/), 'Old test rows');
    await user.click(within(bar).getByRole('button', { name: 'Reject 1 row' }));
    await screen.findByText('1 row decided');
    expect(sent()[0]!.body).toEqual({
      decision: 'REJECT',
      rows: [{ id: ROW2, version: 1 }],
      remarks: 'Old test rows',
    });
  });
});

// ---------------------------------------------------------------------------
describe('same person as an earlier row (D5A)', () => {
  it('approve is chosen, no "different person" tick, and the list says which row', async () => {
    const { user, sent } = open('/verification', {
      'GET /verification': () => page([item({ sameAsRow: 3, possibleDuplicate: true })]),
      [`GET /verification/${ROW}`]: () =>
        ok(
          detail({
            sameAs: { id: ROW2, rowNumber: 3 },
            possibleDuplicate: true,
            matches: [existing],
          }),
        ),
      [`POST /verification/${ROW}`]: () =>
        ok({ status: 'DUPLICATE_LINKED', candidateNo: 'CAN-2026-0002' }),
    });
    expect(await screen.findByText('Same person as row 3')).toBeVisible();
    const panel = await openRow(user);
    expect(await within(panel).findByRole('radio', { name: /^Approve/ })).toBeChecked();
    expect(within(panel).getByText(/added to the candidate made from that row/)).toBeVisible();
    expect(within(panel).queryByRole('checkbox', { name: /different person/ })).toBeNull();
    await user.click(within(panel).getByRole('button', { name: 'Approve row' }));
    expect(await within(panel).findByText('Linked to candidate CAN-2026-0002.')).toBeVisible();
    expect(sent()[0]!.body).toEqual({ version: 3, decision: 'APPROVE', confirmNewPerson: false });
  });
});
