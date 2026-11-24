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
