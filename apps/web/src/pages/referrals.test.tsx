/** R3 — open opportunities, referring a candidate, my referrals. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { MyReferralDetail, Opportunity, ReferralFormOptions } from '@hr/shared';
import { baseHandlers, devEmployee, fail, fakeApi, ok, renderApp } from '../test/render-app';

const V = '11111111-aaaa-4111-8111-111111111111';
const vacancy: Opportunity = {
  id: V,
  requestNo: null,
  jobRole: 'Data Analyst',
  domain: 'Data',
  location: 'Head Office',
  employmentType: 'Full-time',
  openPositions: 2,
  minExperienceYears: 1,
  maxExperienceYears: 3,
  requiredSkills: ['SQL'],
  jobDescription: 'Find insights',
};
const options: ReferralFormOptions = {
  referredBy: 'Dev Employee',
  enabled: true,
  domains: [{ id: '22222222-aaaa-4111-8111-111111111111', name: 'Data' }],
  locations: [
    { id: '33333333-aaaa-4111-8111-111111111111', name: 'Head Office' },
    { id: '44444444-aaaa-4111-8111-111111111111', name: 'Pune' },
  ],
  consentText: 'I confirm that I have permission from the candidate.',
  consentVersion: 'v1',
  maxUploadMb: 1,
};
const R = '55555555-aaaa-4111-8111-111111111111';
const referral: MyReferralDetail = {
  id: R,
  referralNo: 'REF-2026-0007',
  candidateName: 'Anil Kumar',
  domain: 'Data',
  position: 'Data Analyst',
  category: 'ACTIVE_VACANCY',
  status: 'SUBMITTED',
  submittedAt: '2026-11-24T06:00:00.000Z',
  lastUpdatedAt: '2026-11-24T06:00:00.000Z',
  version: 1,
  canWithdraw: true,
  phone: '9876543210',
  email: 'anil@example.com',
  currentDesignation: null,
  experienceYears: 1,
  preferredLocations: ['Pune'],
  skills: ['SQL'],
  remarks: null,
  resumeFileName: 'anil.pdf',
  consentText: options.consentText,
  timeline: [{ status: 'SUBMITTED', at: '2026-11-24T06:00:00.000Z' }],
};
const pdf = (name = 'anil.pdf', size = 20) =>
  new File(['x'.repeat(size)], name, { type: 'application/pdf' });

function openForm(
  path: string,
  post: Parameters<typeof fakeApi>[0][string] = () => ({ status: 201, body: { data: referral } }),
  extra: Parameters<typeof fakeApi>[0] = {},
) {
  const api = fakeApi({
    ...baseHandlers(),
    'GET /opportunities': () => ok([vacancy]),
    'GET /referrals/form-options': () => ok(options),
    'POST /referrals': post,
    [`GET /referrals/mine/${R}`]: () => ok(referral),
    ...extra,
  });
  const { router } = renderApp(path, { signedInAs: 'DEV-0004' });
  const sent = () =>
    api.calls
      .filter((c) => c.method === 'POST')
      .map((c) => {
        const form = c.body as FormData;
        return {
          data: JSON.parse(String(form.get('data'))) as Record<string, unknown>,
          file: form.get('resume') as File,
          headers: c.headers,
        };
      });
  return { api, router, sent };
}

async function fill(options_: { file?: File | null } = {}) {
  const user = userEvent.setup({ applyAccept: false });
  await user.type(await screen.findByLabelText(/Candidate name/), 'Anil Kumar');
  await user.type(screen.getByLabelText(/Contact number/), '98765 43210');
  await user.type(screen.getByLabelText(/^Email/), 'anil@example.com');
  await user.selectOptions(screen.getByLabelText(/Domain/), 'Data');
  await user.type(screen.getByLabelText(/Experience/), '1.5');
  await user.click(screen.getByLabelText('Head Office'));
  await user.click(screen.getByLabelText('Pune'));
  await user.type(screen.getByLabelText(/Skills/), 'SQL{Enter}');
  if (options_.file !== null) {
    await user.upload(screen.getByLabelText(/Resume/), options_.file ?? pdf());
  }
  await user.click(screen.getByRole('checkbox', { name: /permission from the candidate/ }));
  return user;
}
const submit = () => screen.getByRole('button', { name: 'Submit referral' });

// ---------------------------------------------------------------------------
describe('menu', () => {
  it.each([
    ['employee', devEmployee.roles],
    ['manager', ['EMPLOYEE', 'MANAGER'] as const],
    ['admin', ['EMPLOYEE', 'ADMIN'] as const],
  ])('%s sees Open opportunities and My referrals', async (_who, roles) => {
    fakeApi({
      ...baseHandlers({ ...devEmployee, roles: [...roles] }),
      'GET /opportunities': () => ok([]),
    });
    renderApp('/opportunities', { signedInAs: 'DEV-0004' });
    const menu = await screen.findByRole('navigation', { name: 'Main menu' });
    expect(within(menu).getByRole('link', { name: 'Open opportunities' })).toBeInTheDocument();
    expect(within(menu).getByRole('link', { name: 'My referrals' })).toBeInTheDocument();
    expect(await screen.findByText(/no open vacancies/)).toBeInTheDocument();
  });

  it('someone without the permission has neither, and cannot open the page', async () => {
    fakeApi(baseHandlers({ ...devEmployee, permissions: ['requisition.view_own'] }));
    renderApp('/opportunities', { signedInAs: 'DEV-0004' });
    expect(await screen.findByText(/don’t have access/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'My referrals' })).not.toBeInTheDocument();
  });
});

describe('open opportunities', () => {
  it('shows a card and leads to the form for that vacancy', async () => {
    openForm('/opportunities');
    expect(await screen.findByRole('heading', { name: 'Data Analyst' })).toBeInTheDocument();
    expect(screen.getByText('2 openings')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Recommend a candidate/ })).toHaveAttribute(
      'href',
      `/referrals/new?vacancy=${V}`,
    );
  });
});

describe('refer a candidate', () => {
  it('for a vacancy: sends the form and the file, then shows the confirmation', async () => {
    const { router, sent } = openForm(`/referrals/new?vacancy=${V}`);
    await fill();
    expect(screen.getByLabelText(/Open vacancy/)).toHaveValue(V);
    expect(screen.getByLabelText('Referred by')).toHaveValue('Dev Employee');
    await userEvent.click(submit());
    expect(await screen.findByText('REF-2026-0007 has been sent to HR')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/referrals/${R}`);
    const [first] = sent();
    expect(first?.data).toMatchObject({
      category: 'ACTIVE_VACANCY',
      requisitionId: V,
      candidateName: 'Anil Kumar',
      experienceYears: 1.5,
      preferredLocationIds: options.locations.map((l) => l.id),
      skills: ['SQL'],
      consent: true,
      consentVersion: 'v1',
    });
    expect(first?.file.name).toBe('anil.pdf');
    // The browser must set the multipart boundary itself.
    expect(first?.headers['Content-Type']).toBeUndefined();
    expect(first?.headers['X-Dev-User']).toBe('DEV-0004');
  });

  it('switching to a general recommendation drops the vacancy', async () => {
    const { sent } = openForm(`/referrals/new?vacancy=${V}`);
    await fill();
    await userEvent.click(screen.getByLabelText('General recommendation'));
    expect(screen.queryByLabelText(/Open vacancy/)).not.toBeInTheDocument();
    await userEvent.click(submit());
    await screen.findByText(/has been sent to HR/);
    expect(sent()[0]?.data).toMatchObject({ category: 'GENERAL', requisitionId: null });
  });

  it('shows everything that is missing, including resume and consent; sends nothing', async () => {
    const { sent } = openForm('/referrals/new');
    await userEvent.click(await screen.findByRole('button', { name: 'Submit referral' }));
    for (const message of [
      'Candidate name is required',
      'Choose a domain',
      'Choose at least one location',
      'Add at least one skill',
      'Please attach the resume',
      'Please confirm you have the candidate’s permission',
    ]) {
      expect(await screen.findByText(message)).toBeInTheDocument();
    }
    expect(sent()).toHaveLength(0);
  });

  it.each([
    ['the wrong type', pdf('resume.exe'), 'The resume must be a PDF or Word (.docx) document'],
    ['too large', pdf('big.pdf', 1024 * 1024 + 1), 'At most 1 MB'],
    ['empty', pdf('empty.pdf', 0), 'This file is empty'],
  ])('a resume that is %s is refused before sending', async (_label, file, message) => {
    const { sent } = openForm('/referrals/new');
    await fill({ file });
    expect(screen.getByText(message)).toBeInTheDocument();
    await userEvent.click(submit());
    expect(sent()).toHaveLength(0);
  });

  it('a problem the server finds in the file is shown at the resume', async () => {
    openForm('/referrals/new', () =>
      fail(400, 'VALIDATION_ERROR', 'Some fields are missing or invalid', [
        { path: 'resume', message: 'The file’s content does not match its name' },
      ]),
    );
    await fill();
    await userEvent.click(submit());
    expect(
      await screen.findByText('The file’s content does not match its name'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Resume/)).toHaveAttribute('aria-invalid', 'true');
  });

  it('the duplicate warning can be confirmed', async () => {
    const { sent } = openForm('/referrals/new', ({ body }) => {
      const data = JSON.parse(String((body as FormData).get('data'))) as {
        confirmDuplicate?: boolean;
      };
      return data.confirmDuplicate
        ? { status: 201, body: { data: referral } }
        : fail(409, 'DUPLICATE_WARNING', 'You already referred someone (REF-2026-0003).');
    });
    await fill();
    await userEvent.click(submit());
    expect(await screen.findByText(/REF-2026-0003/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Submit anyway' }));
    expect(await screen.findByText(/has been sent to HR/)).toBeInTheDocument();
    expect(sent()).toHaveLength(2);
    expect(sent()[1]?.file.name).toBe('anil.pdf');
  });

  it('if the consent wording changed meanwhile, the new one is shown and must be ticked again', async () => {
    let version = 'v1';
    openForm(
      '/referrals/new',
      () => {
        version = 'v2';
        return fail(409, 'CONFLICT', 'The consent wording has changed.');
      },
      {
        'GET /referrals/form-options': () =>
          ok({
            ...options,
            consentVersion: version,
            consentText: `Wording ${version}: permission from the candidate`,
          }),
      },
    );
    await fill();
    await userEvent.click(submit());
    const box = await screen.findByRole('checkbox', { name: /Wording v2/ });
    await waitFor(() => expect(box).not.toBeChecked());
    expect(screen.getByLabelText(/Candidate name/)).toHaveValue('Anil Kumar'); // nothing lost
  });

  it('a vacancy that closed meanwhile is explained', async () => {
    openForm('/referrals/new?vacancy=99999999-aaaa-4111-8111-111111111111');
    expect(await screen.findByText(/no longer open/)).toBeInTheDocument();
    expect(screen.getByLabelText('General recommendation')).toBeChecked();
  });

  it('says so when referrals are switched off', async () => {
    openForm('/referrals/new', undefined, {
      'GET /referrals/form-options': () => ok({ ...options, enabled: false }),
    });
    expect(await screen.findByText(/switched off/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Submit referral' })).not.toBeInTheDocument();
  });
});

describe('my referrals', () => {
  it('shows tiles and the list in plain language', async () => {
    fakeApi({
      ...baseHandlers(),
      'GET /referrals/mine/summary': () =>
        ok({ total: 4, submitted: 1, underReview: 2, shortlisted: 1, joined: 0 }),
      'GET /referrals/mine': () =>
        ok({ items: [{ ...referral, status: 'HR_REVIEW' }], total: 1, page: 1, pageSize: 10 }),
    });
    renderApp('/referrals', { signedInAs: 'DEV-0004' });
    const tiles = await screen.findByRole('region', { name: 'Summary' });
    await waitFor(() =>
      expect(within(tiles).getByText('Total referrals').nextSibling).toHaveTextContent('4'),
    );
    const table = await screen.findByRole('table');
    expect(within(table).getByText('Under HR review')).toBeInTheDocument();
    expect(within(table).getByRole('link', { name: 'REF-2026-0007' })).toHaveAttribute(
      'href',
      `/referrals/${R}`,
    );
  });

  it('withdrawing asks first, then shows the new status', async () => {
    const api = fakeApi({
      ...baseHandlers(),
      [`GET /referrals/mine/${R}`]: () => ok(referral),
      [`POST /referrals/mine/${R}/withdraw`]: () =>
        ok({ ...referral, status: 'WITHDRAWN', canWithdraw: false, version: 2 }),
    });
    renderApp(`/referrals/${R}`, { signedInAs: 'DEV-0004' });
    await userEvent.click(await screen.findByRole('button', { name: 'Withdraw referral' }));
    expect(api.calls.some((c) => c.method === 'POST')).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Yes, withdraw' }));
    expect(await screen.findByText('Withdrawn')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Withdraw referral' })).not.toBeInTheDocument();
    expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({ version: 1 });
  });

  it('no withdraw button once HR shortlisted; someone else’s is "not found"', async () => {
    fakeApi({
      ...baseHandlers(),
      [`GET /referrals/mine/${R}`]: () =>
        ok({ ...referral, status: 'SHORTLISTED', canWithdraw: false }),
    });
    const { unmount } = renderApp(`/referrals/${R}`, { signedInAs: 'DEV-0004' });
    expect(await screen.findByText('Shortlisted')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Withdraw/ })).not.toBeInTheDocument();
    unmount();
    fakeApi({
      ...baseHandlers(),
      [`GET /referrals/mine/${R}`]: () => fail(404, 'NOT_FOUND', 'Referral not found'),
    });
    renderApp(`/referrals/${R}`, { signedInAs: 'DEV-0004' });
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});
