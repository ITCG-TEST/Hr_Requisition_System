/** R5 — HR's referral list and detail. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CurrentUser, HrReferral, HrReferralDetail } from '@hr/shared';
import { baseHandlers, devEmployee, fail, fakeApi, ok, renderApp } from '../test/render-app';

type Handlers = Parameters<typeof fakeApi>[0];

const R = '55555555-aaaa-4111-8111-111111111111';
const OTHER = '66666666-aaaa-4111-8111-111111111111';
const Q = '77777777-aaaa-4111-8111-111111111111';
const DOMAIN = '22222222-aaaa-4111-8111-111111111111';
const devHr: CurrentUser = {
  ...devEmployee,
  employeeCode: 'DEV-0002',
  fullName: 'Dev HR',
  roles: ['EMPLOYEE', 'HR'],
  permissions: [...devEmployee.permissions, 'referral.manage', 'candidate.manage'],
};
const item: HrReferral = {
  id: R,
  referralNo: 'REF-2026-0007',
  candidateName: 'Anil Kumar',
  phone: '9876543210',
  email: 'anil@example.com',
  domain: 'Data',
  position: null,
  requestNo: null,
  category: 'GENERAL',
  status: 'SUBMITTED',
  referrerName: 'Dev Employee',
  submittedAt: '2026-11-24T06:00:00.000Z',
  possibleDuplicate: false,
};
const referral: HrReferralDetail = {
  ...item,
  version: 3,
  isOwn: false,
  currentDesignation: null,
  experienceYears: 1,
  preferredLocations: ['Pune'],
  skills: ['SQL'],
  remarks: 'Worked with me',
  consent: { text: 'I have permission.', version: 'v1', at: '2026-11-24T06:00:00.000Z' },
  resume: { fileName: 'anil cv.pdf', sizeBytes: 2048 },
  linkedRequisition: null,
  nextStatuses: ['HR_REVIEW', 'REJECTED', 'WITHDRAWN'],
  canLinkRequisition: true,
  linkedCandidate: null,
  application: null,
  canProcess: false,
  processBlocked: null,
  timeline: {
    stages: {
      SUBMITTED: '2026-11-24T06:00:00.000Z',
      HR_REVIEW: null,
      SHORTLISTED: null,
      INTERVIEW: null,
      SELECTED: null,
    },
    closed: null,
    days: 3,
  },
  history: [
    {
      status: 'SUBMITTED',
      isNote: false,
      by: 'Dev Employee',
      remarks: null,
      at: '2026-11-24T06:00:00.000Z',
    },
  ],
  matches: { candidates: [], referrals: [] },
};
const page = (items: HrReferral[], total = items.length) =>
  ok({ items, total, page: 1, pageSize: 20 });

function openList(path: string, answer: () => ReturnType<typeof ok> = () => page([item])) {
  const queries: URLSearchParams[] = [];
  fakeApi({
    ...baseHandlers(devHr),
    'GET /referrals/manage': ({ url }) => {
      // The menu's own count is not the list.
      if (url.searchParams.get('pageSize') !== '1') queries.push(url.searchParams);
      return answer();
    },
    'GET /referrals/form-options': () => ok({ domains: [{ id: DOMAIN, name: 'Data' }] }),
  });
  const { router } = renderApp(path, { signedInAs: 'DEV-0002' });
  const last = () => Object.fromEntries(queries.at(-1) ?? []);
  return { router, last };
}

function openDetail(r: HrReferralDetail = referral, extra: Handlers = {}) {
  const api = fakeApi({
    ...baseHandlers(devHr),
    'GET /referrals/manage': () => page([item]),
    [`GET /referrals/manage/${R}`]: () => ok(r),
    'GET /referrals/manage/requisition-options': () =>
      ok([{ id: Q, name: 'HR-2026-0004 · Data Analyst · Pune' }]),
    ...extra,
  });
  renderApp(`/referrals/manage/${R}`, { signedInAs: 'DEV-0002' });
  const sent = () =>
    api.calls.filter((c) => c.method === 'POST').map((c) => ({ path: c.path, body: c.body }));
  return { api, sent, user: userEvent.setup() };
}

// ---------------------------------------------------------------------------
describe('who sees it', () => {
  it('HR has the menu item with the number of new referrals; only it is marked current', async () => {
    openList('/referrals/manage');
    const menu = await screen.findByRole('navigation', { name: 'Main menu' });
    const link = await within(menu).findByRole('link', { name: /Manage referrals\s*1\s*waiting/ });
    expect(link).toHaveAttribute('aria-current', 'page');
    expect(within(menu).getByRole('link', { name: 'My referrals' })).not.toHaveAttribute(
      'aria-current',
    );
  });

  it.each(['/referrals/manage', `/referrals/manage/${R}`])(
    'an employee has no menu item, and %s asks the server for nothing',
    async (path) => {
      const api = fakeApi(baseHandlers());
      renderApp(path, { signedInAs: 'DEV-0004' });
      const menu = await screen.findByRole('navigation', { name: 'Main menu' });
      expect(within(menu).queryByRole('link', { name: /Manage referrals/ })).toBeNull();
      expect(screen.queryByRole('heading', { name: 'Manage referrals' })).toBeNull();
      expect(api.calls.some((c) => c.path.startsWith('/referrals/manage'))).toBe(false);
    },
  );

  it('"My referrals" stays marked current on an own referral', async () => {
    fakeApi(baseHandlers());
    renderApp(`/referrals/${R}`, { signedInAs: 'DEV-0004' });
    const link = await screen.findByRole('link', { name: 'My referrals' });
    expect(link).toHaveAttribute('aria-current', 'page');
  });
});

// ---------------------------------------------------------------------------
describe('list', () => {
  it('shows each referral, and flags a possible duplicate', async () => {
    openList('/referrals/manage', () =>
      page([
        { ...item, possibleDuplicate: true },
        {
          ...item,
          id: OTHER,
          referralNo: 'REF-2026-0008',
          position: 'Tester',
          requestNo: 'HR-2026-0004',
        },
      ]),
    );
    const table = await screen.findByRole('table');
    const [first, second] = within(table).getAllByRole('row').slice(1);
    expect(within(first!).getByRole('link')).toHaveAttribute('href', `/referrals/manage/${R}`);
    expect(first).toHaveTextContent('Possible duplicate');
    expect(second).not.toHaveTextContent('Possible duplicate');
    expect(second).toHaveTextContent('TesterHR-2026-0004');
  });

  it('search and filters are sent and kept in the address; changing one goes to page 1', async () => {
    const { router, last } = openList('/referrals/manage?page=2', () => page([item], 60));
    const user = userEvent.setup();
    await screen.findByRole('table');
    expect(last()).toEqual({ page: '2', pageSize: '20' });
    await user.type(screen.getByLabelText('Search'), ' anil {Enter}');
    await waitFor(() => expect(last()).toEqual({ search: 'anil', pageSize: '20' }));
    await user.selectOptions(screen.getByLabelText('Status'), 'HR_REVIEW');
    await user.selectOptions(screen.getByLabelText('Type'), 'GENERAL');
    await user.selectOptions(await screen.findByLabelText('Domain'), 'Data');
    await user.selectOptions(screen.getByLabelText('Order'), 'oldest');
    const all = {
      search: 'anil',
      status: 'HR_REVIEW',
      category: 'GENERAL',
      domainId: DOMAIN,
      sort: 'oldest',
    };
    await waitFor(() => expect(last()).toEqual({ ...all, pageSize: '20' }));
    expect(Object.fromEntries(new URLSearchParams(router.state.location.search))).toEqual(all);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(last()).toEqual({ ...all, page: '2', pageSize: '20' }));
  });

  it('"Back to all referrals" returns to the filtered list', async () => {
    fakeApi({
      ...baseHandlers(devHr),
      'GET /referrals/manage': () => page([item]),
      [`GET /referrals/manage/${R}`]: () => ok(referral),
    });
    const { router } = renderApp('/referrals/manage?status=SUBMITTED', { signedInAs: 'DEV-0002' });
    await userEvent.click(await screen.findByRole('link', { name: 'REF-2026-0007' }));
    await userEvent.click(await screen.findByRole('link', { name: 'Back to all referrals' }));
    expect(router.state.location.search).toBe('?status=SUBMITTED');
  });

  it('nothing found: says so, and the filters can be cleared', async () => {
    const { last } = openList('/referrals/manage?search=zzz', () => page([]));
    await screen.findByText('No referrals match.');
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(last()).toEqual({ pageSize: '20' }));
    expect(screen.getByLabelText('Search')).toHaveValue('');
    expect(await screen.findByText('No referrals here yet.')).toBeInTheDocument();
  });

  it('a mistyped address shows the full list; a server problem is explained', async () => {
    const { last } = openList('/referrals/manage?status=NOPE&page=x', () =>
      fail(503, 'SERVICE_UNAVAILABLE', 'Service temporarily unavailable'),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Service temporarily unavailable');
    expect(last()).toEqual({ pageSize: '20' });
  });
});

// ---------------------------------------------------------------------------
describe('detail', () => {
  it('shows what was submitted, the consent and the history', async () => {
    openDetail();
    await screen.findByRole('heading', { name: 'Anil Kumar' });
    for (const text of [
      'anil@example.com',
      '9876543210',
      'Dev Employee',
      'Fresher',
      'Worked with me',
      'I have permission.',
      'No particular vacancy',
    ]) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
    expect(screen.queryByText('Possible duplicates')).toBeNull();
  });

  it('shows possible duplicates and what is the same', async () => {
    openDetail({
      ...referral,
      possibleDuplicate: true,
      matches: {
        candidates: [
          {
            id: 'c',
            candidateNo: 'CAN-1',
            fullName: 'A Kumar',
            email: 'anil@example.com',
            phone: null,
            matchedOn: ['email'],
          },
        ],
        referrals: [
          {
            id: OTHER,
            referralNo: 'REF-2026-0002',
            candidateName: 'Anil K',
            referrerName: 'Someone Else',
            status: 'HR_REVIEW',
            submittedAt: '2026-11-20T06:00:00.000Z',
            matchedOn: ['phone', 'email'],
          },
        ],
      },
    });
    await screen.findByRole('heading', { name: 'Possible duplicates' });
    expect(screen.getByText('Candidate CAN-1')).toBeInTheDocument();
    expect(screen.getByText('Same email')).toBeInTheDocument();
    expect(screen.getByText('Same phone number and email')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /REF-2026-0002/ })).toHaveAttribute(
      'href',
      `/referrals/manage/${OTHER}`,
    );
  });

  it('an unknown referral shows the not-found page', async () => {
    openDetail(referral, {
      [`GET /referrals/manage/${R}`]: () => fail(404, 'NOT_FOUND', 'Referral not found'),
    });
    expect(await screen.findByRole('heading', { name: /not found/i })).toBeInTheDocument();
  });

  it('own referral: explained, and no actions at all', async () => {
    openDetail({ ...referral, isOwn: true, nextStatuses: [], canLinkRequisition: false });
    expect(await screen.findByText(/Another HR user must handle it/)).toBeInTheDocument();
    expect(screen.queryByText('Handle this referral')).toBeNull();
    for (const name of ['Add note', 'Start HR review', 'Reject', 'Link']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });
});

// ---------------------------------------------------------------------------
describe('status', () => {
  it('offers only what is possible, asks first, then shows the new status', async () => {
    const { sent, user } = openDetail(referral, {
      [`POST /referrals/manage/${R}/status`]: () =>
        ok({ ...referral, version: 4, status: 'HR_REVIEW', nextStatuses: ['SHORTLISTED'] }),
    });
    await user.click(await screen.findByRole('button', { name: 'Start HR review' }));
    expect(screen.queryByRole('button', { name: 'Shortlist' })).toBeNull();
    expect(sent()).toEqual([]); // nothing yet
    await user.type(screen.getByLabelText(/Remarks/), 'ok');
    await user.click(screen.getByRole('button', { name: 'Confirm: start hr review' }));
    expect(await screen.findByRole('button', { name: 'Shortlist' })).toBeInTheDocument();
    expect(sent()).toEqual([
      {
        path: `/referrals/manage/${R}/status`,
        body: { status: 'HR_REVIEW', remarks: 'ok', version: 3 },
      },
    ]);
  });

  it('rejecting needs a reason; going back sends nothing', async () => {
    const { sent, user } = openDetail();
    await user.click(await screen.findByRole('button', { name: 'Reject' }));
    expect(screen.getByText(/This cannot be undone/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Confirm: reject' }));
    expect(await screen.findByText(/Please say why/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Go back' }));
    expect(screen.getByRole('button', { name: 'Start HR review' })).toBeInTheDocument();
    expect(sent()).toEqual([]);
  });

  it('someone else changed it: says so, shows the latest, keeps the note being typed', async () => {
    let current = referral;
    const { user } = openDetail(referral, {
      [`GET /referrals/manage/${R}`]: () => ok(current),
      [`POST /referrals/manage/${R}/status`]: () => {
        current = { ...referral, version: 9, status: 'SHORTLISTED', nextStatuses: ['INTERVIEW'] };
        return fail(409, 'CONFLICT', 'This referral was changed by someone else.');
      },
    });
    await user.type(await screen.findByLabelText('Internal note'), 'draft');
    await user.click(screen.getByRole('button', { name: 'Start HR review' }));
    await user.click(screen.getByRole('button', { name: 'Confirm: start hr review' }));
    expect(await screen.findByRole('button', { name: 'Move to interview' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('changed by someone else');
    expect(screen.getByLabelText('Internal note')).toHaveValue('draft');
  });

  it('a closed referral has no status buttons or link, but notes can still be added', async () => {
    openDetail({ ...referral, status: 'JOINED', nextStatuses: [], canLinkRequisition: false });
    expect(await screen.findByText(/This referral is closed/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Link to a requisition/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Add note' })).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
describe('notes and links', () => {
  it('an empty note is refused; a note is added to the history and the box is emptied', async () => {
    const { sent, user } = openDetail(referral, {
      [`POST /referrals/manage/${R}/notes`]: () =>
        ok({
          ...referral,
          version: 4,
          history: [
            ...referral.history,
            {
              status: 'SUBMITTED',
              isNote: true,
              by: 'Dev HR',
              remarks: 'Call on Monday',
              at: '2026-11-24T07:00:00.000Z',
            },
          ],
        }),
    });
    const add = await screen.findByRole('button', { name: 'Add note' });
    await user.click(add);
    expect(await screen.findByText('Please write a note')).toBeInTheDocument();
    expect(sent()).toEqual([]);
    await user.type(screen.getByLabelText('Internal note'), 'Call on Monday');
    await user.click(add);
    expect(await screen.findByText('Call on Monday', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByLabelText('Internal note')).toHaveValue('');
    expect(sent().map((s) => s.body)).toEqual([{ note: 'Call on Monday', version: 3 }]);
  });

  it('a general referral can be linked, and the link removed', async () => {
    const name = 'HR-2026-0004 · Data Analyst';
    const { sent, user } = openDetail(referral, {
      [`POST /referrals/manage/${R}/link-requisition`]: ({ body }) => {
        const linked = (body as { requisitionId: string | null }).requisitionId;
        return ok({
          ...referral,
          version: linked ? 4 : 5,
          linkedRequisition: linked ? { id: Q, name } : null,
        });
      },
    });
    await screen.findByRole('option', { name: /HR-2026-0004/ });
    await user.click(screen.getByRole('button', { name: 'Link' }));
    expect(await screen.findByText('Choose a requisition')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText(/Link to a requisition/), Q);
    await user.click(screen.getByRole('button', { name: 'Link' }));
    await user.click(await screen.findByRole('button', { name: 'Remove link' }));
    expect(await screen.findByRole('button', { name: 'Link' })).toBeInTheDocument();
    expect(sent().map((s) => s.body)).toEqual([
      { requisitionId: Q, version: 3 },
      { requisitionId: null, version: 4 },
    ]);
  });
});

// ---------------------------------------------------------------------------
describe('recruitment', () => {
  const C = '88888888-aaaa-4111-8111-111111111111';
  const ready: HrReferralDetail = {
    ...referral,
    status: 'HR_REVIEW',
    canProcess: true,
    linkedRequisition: { id: Q, name: 'HR-2026-0004 · Data Analyst' },
  };
  const existing = {
    id: C,
    candidateNo: 'CAN-2026-0001',
    fullName: 'A Kumar',
    email: 'anil@example.com',
    phone: null,
  };
  const linked = {
    ...ready,
    version: 4,
    linkedCandidate: { id: C, candidateNo: 'CAN-2026-0001', fullName: 'A Kumar' },
  };
  const added = {
    ...ready,
    version: 4,
    canProcess: false,
    canLinkRequisition: false,
    application: {
      requestNo: 'HR-2026-0004',
      candidateNo: 'CAN-2026-0002',
      addedAt: '2026-11-24T07:00:00.000Z',
    },
  };
  const PROCESS = `POST /referrals/manage/${R}/process`;
  const LINK = `POST /referrals/manage/${R}/link-candidate`;

  it('not shown when the server does not offer it', async () => {
    openDetail({ ...ready, canProcess: false });
    await screen.findByText('Handle this referral');
    expect(screen.queryByRole('heading', { name: 'Recruitment' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add to recruitment' })).toBeNull();
  });

  it('says why it is not possible yet', async () => {
    openDetail({ ...ready, processBlocked: 'Start the HR review first.' });
    expect(
      await screen.findByText('Not possible yet: Start the HR review first.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add to recruitment' })).toBeNull();
  });

  it('a new person: asks first, then shows where they were added', async () => {
    const { sent, user } = openDetail(ready, { [PROCESS]: () => ok(added) });
    await user.click(await screen.findByRole('button', { name: 'Add to recruitment' }));
    expect(screen.getByText(/as a new candidate/)).toBeInTheDocument();
    expect(sent()).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Yes, add' }));
    expect(await screen.findByText('CAN-2026-0002')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add to recruitment' })).toBeNull();
    expect(sent()).toEqual([
      { path: `/referrals/manage/${R}/process`, body: { confirmNewPerson: false, version: 3 } },
    ]);
  });

  it('a candidate matches: HR must use them, or confirm it is someone else', async () => {
    const withMatch: HrReferralDetail = {
      ...ready,
      matches: { candidates: [{ ...existing, matchedOn: ['email'] }], referrals: [] },
    };
    const { sent, user } = openDetail(withMatch, { [PROCESS]: () => ok(added) });
    await user.click(await screen.findByRole('button', { name: 'Add to recruitment' }));
    const yes = screen.getByRole('button', { name: 'Yes, add' });
    expect(yes).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /different person/ }));
    await user.click(yes);
    await screen.findByText('CAN-2026-0002');
    expect(sent().map((s) => s.body)).toEqual([{ confirmNewPerson: true, version: 3 }]);
  });

  it('a match that only the server knows of: warns, then asks to confirm', async () => {
    let calls = 0;
    const { sent, user } = openDetail(ready, {
      [PROCESS]: () =>
        ++calls === 1
          ? fail(409, 'DUPLICATE_WARNING', 'A candidate already exists (CAN-2026-0009).')
          : ok(added),
    });
    await user.click(await screen.findByRole('button', { name: 'Add to recruitment' }));
    await user.click(screen.getByRole('button', { name: 'Yes, add' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('CAN-2026-0009');
    expect(screen.getByRole('button', { name: 'Yes, add' })).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /different person/ }));
    await user.click(screen.getByRole('button', { name: 'Yes, add' }));
    await screen.findByText('CAN-2026-0002');
    expect(sent().map((s) => (s.body as { confirmNewPerson: boolean }).confirmNewPerson)).toEqual([
      false,
      true,
    ]);
  });

  it('uses the matching candidate, and can remove the link again', async () => {
    const withMatch: HrReferralDetail = {
      ...ready,
      matches: { candidates: [{ ...existing, matchedOn: ['email'] }], referrals: [] },
    };
    const { sent, user } = openDetail(withMatch, {
      [LINK]: ({ body }) =>
        ok((body as { candidateId: string | null }).candidateId ? linked : withMatch),
    });
    await user.click(
      await screen.findByRole('button', { name: 'Use this candidate: A Kumar, CAN-2026-0001' }),
    );
    await user.click(await screen.findByRole('button', { name: 'Add to recruitment' }));
    expect(await screen.findByText(/as CAN-2026-0001/)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull(); // no new person is made
    await user.click(screen.getByRole('button', { name: 'Remove candidate link' }));
    await screen.findByRole('button', { name: 'Use this candidate: A Kumar, CAN-2026-0001' });
    expect(sent().map((s) => s.body)).toEqual([
      { candidateId: C, version: 3 },
      { candidateId: null, version: 4 },
    ]);
  });

  it('finds another candidate; too short a search is not sent', async () => {
    const searches: (string | null)[] = [];
    const { user, sent } = openDetail(ready, {
      'GET /referrals/manage/candidate-options': ({ url }) => {
        searches.push(url.searchParams.get('search'));
        return ok(searches.length === 1 ? [] : [existing]);
      },
      [LINK]: () => ok(linked),
    });
    const box = await screen.findByLabelText('Find a candidate');
    await user.type(box, 'a{Enter}');
    expect(await screen.findByText('Type at least 2 characters')).toBeInTheDocument();
    expect(searches).toEqual([]);
    await user.type(box, 'zz{Enter}');
    expect(await screen.findByText('No candidate found.')).toBeInTheDocument();
    await user.clear(box);
    await user.type(box, 'A & K{Enter}');
    await user.click(
      await screen.findByRole('button', { name: 'Use this candidate: A Kumar, CAN-2026-0001' }),
    );
    expect(await screen.findByText('Remove candidate link')).toBeInTheDocument();
    expect(searches).toEqual(['azz', 'A & K']);
    expect(sent().map((s) => s.body)).toEqual([{ candidateId: C, version: 3 }]);
  });

  it('a search that finds only the match above says so', async () => {
    const { user } = openDetail(
      {
        ...ready,
        matches: { candidates: [{ ...existing, matchedOn: ['email'] }], referrals: [] },
      },
      { 'GET /referrals/manage/candidate-options': () => ok([existing]) },
    );
    await user.type(await screen.findByLabelText('Find a candidate'), 'kumar{Enter}');
    expect(await screen.findByText('No other candidate found.')).toBeInTheDocument();
  });

  it('already added by someone else: the latest is shown', async () => {
    let current: HrReferralDetail = ready;
    const { user } = openDetail(ready, {
      [`GET /referrals/manage/${R}`]: () => ok(current),
      [PROCESS]: () => {
        current = added;
        return fail(409, 'CONFLICT', 'This referral was already added to recruitment.');
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Add to recruitment' }));
    await user.click(screen.getByRole('button', { name: 'Yes, add' }));
    expect(await screen.findByText('CAN-2026-0002')).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
describe('resume', () => {
  afterEach(() => vi.restoreAllMocks());

  function watchDownloads() {
    const saved: string[] = [];
    URL.createObjectURL = vi.fn(() => 'blob:test');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push(`${this.href} ${this.download}`);
    });
    return saved;
  }

  it('is fetched with the sign-in information and saved under the server’s name', async () => {
    const saved = watchDownloads();
    const { api, user } = openDetail(referral, {
      [`GET /referrals/manage/${R}/resume`]: () => ({
        body: null,
        file: {
          content: '%PDF',
          headers: { 'Content-Disposition': 'attachment; filename="anilkumar_fresher.pdf"' },
        },
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Download resume' }));
    await waitFor(() => expect(saved).toEqual(['blob:test anilkumar_fresher.pdf']));
    const call = api.calls.find((c) => c.path.endsWith('/resume'));
    expect(call?.headers).toMatchObject({ 'X-Dev-User': 'DEV-0002' });
  });

  it('a refused file is explained and nothing is saved', async () => {
    const saved = watchDownloads();
    const { user } = openDetail(referral, {
      [`GET /referrals/manage/${R}/resume`]: () =>
        fail(409, 'CONFLICT', 'This file was changed after it was submitted.'),
    });
    await user.click(await screen.findByRole('button', { name: 'Download resume' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('changed after it was submitted');
    expect(saved).toEqual([]);
  });
});

describe('timeline on the referral page (R7)', () => {
  it('shows the date of each stage reached, how it ended and the days taken', async () => {
    openDetail({
      ...referral,
      status: 'REJECTED',
      nextStatuses: [],
      timeline: {
        stages: {
          SUBMITTED: '2026-11-24T06:00:00.000Z',
          HR_REVIEW: '2026-11-25T06:00:00.000Z',
          SHORTLISTED: null,
          INTERVIEW: null,
          SELECTED: null,
        },
        closed: { at: '2026-11-28T06:00:00.000Z', result: 'REJECTED', atStage: 'HR_REVIEW' },
        days: 4,
      },
    });
    const stages = await screen.findByRole('list', { name: 'Stages' });
    const items = within(stages)
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(items).toEqual([
      'Applied24 Nov 2026',
      'HR review25 Nov 2026',
      'Shortlisted–',
      'Interview–',
      'Selected–',
      'Closed28 Nov 2026',
    ]);
    expect(screen.getByText('took 4 days')).toBeInTheDocument();
  });
});
