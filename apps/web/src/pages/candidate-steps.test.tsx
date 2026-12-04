/** C2 — adding candidates and recording the steps of an application (fake server). */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type {
  ApplicationOptions,
  CandidateApplication,
  CandidateDetail,
  CurrentUser,
} from '@hr/shared';
import { baseHandlers, devEmployee, fail, fakeApi, ok, renderApp } from '../test/render-app';

const C = '11111111-dddd-4111-8111-111111111111';
const A = '22222222-dddd-4111-8111-111111111111';
const I = '33333333-dddd-4111-8111-111111111111';
const SRC = '44444444-dddd-4111-8111-111111111111';
const REQ = '55555555-dddd-4111-8111-111111111111';
const MGR = '66666666-dddd-4111-8111-111111111111';
const REASON = '77777777-dddd-4111-8111-111111111111';
const hr: CurrentUser = {
  ...devEmployee,
  employeeCode: 'DEV-0002',
  fullName: 'Dev HR',
  roles: ['EMPLOYEE', 'HR'],
  permissions: [...devEmployee.permissions, 'candidate.manage', 'candidate.view_confidential'],
};
const options: ApplicationOptions = {
  requisitions: [{ id: REQ, name: 'HR-2026-0009 · Tester · Pune' }],
  interviewers: [{ id: MGR, name: 'Dev Manager' }],
  interviewTypes: [],
  contactMethods: [],
  nonJoiningReasons: [{ id: REASON, name: 'Accepted Another Offer' }],
  sources: [{ id: SRC, name: 'LinkedIn' }],
};
const application = (extra: Partial<CandidateApplication> = {}): CandidateApplication => ({
  id: A,
  version: 4,
  canRecord: true,
  nextDecisions: ['SELECTED', 'ON_HOLD', 'REJECTED', 'WITHDRAWN'],
  canRecordJoining: false,
  requisition: { id: REQ, requestNo: 'HR-2026-0009', jobRole: 'Tester' },
  isLegacy: false,
  jobRole: 'Tester',
  legacyRequestRef: null,
  recruiter: 'Dev HR',
  source: 'LinkedIn',
  referralNo: null,
  fromImport: null,
  finalDecision: 'IN_PROGRESS',
  createdAt: '2026-12-04T06:00:00.000Z',
  screenings: [],
  interviews: [],
  followUps: [],
  decisions: [],
  joining: null,
  ...extra,
});
const candidate = (a: CandidateApplication = application()): CandidateDetail => ({
  id: C,
  version: 1,
  candidateNo: 'CAN-2026-0101',
  fullName: 'Made Up New',
  phone: '9876500077',
  email: null,
  currentLocation: null,
  currentCompany: null,
  currentDesignation: null,
  origin: 'DIRECT',
  receivedDate: '2026-12-04',
  source: 'LinkedIn',
  domain: null,
  experienceBand: null,
  qualification: null,
  totalExperienceYears: null,
  noticePeriodDays: null,
  reasonForJobChange: null,
  linkedinUrl: null,
  createdBy: 'Dev HR',
  createdAt: '2026-12-04T06:00:00.000Z',
  salary: null,
  salaryHidden: false,
  applications: [a],
  referrals: [],
  importRows: [],
  timeline: [],
});

function show(path: string, handlers: Parameters<typeof fakeApi>[0] = {}) {
  const api = fakeApi({
    ...baseHandlers(hr),
    'GET /applications/options': () => ok(options),
    'GET /candidates/options': () => ok({ sources: [], domains: [], experienceBands: [] }),
    [`GET /candidates/${C}`]: () => ok(candidate()),
    ...handlers,
  });
  const { router } = renderApp(path, { signedInAs: 'DEV-0002' });
  const sent = (method: string) =>
    api.calls.filter((c) => c.method === method).map((c) => ({ path: c.path, body: c.body }));
  return { router, sent, u: userEvent.setup() };
}

describe('adding a candidate', () => {
  it('checks first, then saves and opens the new candidate', async () => {
    const { u, sent, router } = show('/candidates/new', {
      'POST /candidates': () => ({ status: 201, body: { data: candidate() } }),
    });
    await u.click(await screen.findByRole('button', { name: 'Add candidate' }));
    expect(await screen.findByText('Write the full name')).toBeInTheDocument();
    expect(screen.getByText('Give a phone number or an email')).toBeInTheDocument();
    expect(screen.getByText('Choose a source')).toBeInTheDocument();
    await u.type(screen.getByLabelText(/Full name/), 'Made Up New');
    expect(sent('POST')).toEqual([]);

    await u.type(screen.getByLabelText('Phone'), '9876500077');
    await u.selectOptions(screen.getByLabelText(/Source/), SRC);
    await u.selectOptions(screen.getByLabelText('Add to a requisition now'), REQ);
    await u.click(screen.getByRole('button', { name: 'Add candidate' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/candidates/${C}`));
    expect(sent('POST')[0]!.body).toMatchObject({
      fullName: 'Made Up New',
      phone: '9876500077',
      sourceId: SRC,
      requisitionId: REQ,
      confirmNewPerson: false,
    });
  });

  it('same phone: warns; saving again needs "This is a different person"', async () => {
    let calls = 0;
    const { u, sent } = show('/candidates/new', {
      'POST /candidates': () =>
        ++calls === 1
          ? fail(
              409,
              'DUPLICATE_WARNING',
              'A candidate with this phone or email already exists (CAN-2026-0001).',
            )
          : { status: 201, body: { data: candidate() } },
    });
    await u.type(await screen.findByLabelText(/Full name/), 'Made Up New');
    await u.type(screen.getByLabelText('Phone'), '9876500077');
    await u.selectOptions(screen.getByLabelText(/Source/), SRC);
    await u.click(screen.getByRole('button', { name: 'Add candidate' }));
    expect(await screen.findByText(/already exists \(CAN-2026-0001\)/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add candidate' })).toBeDisabled();
    await u.click(screen.getByRole('checkbox', { name: 'This is a different person' }));
    await u.click(screen.getByRole('button', { name: 'Add candidate' }));
    await waitFor(() => expect(sent('POST')).toHaveLength(2));
    expect(sent('POST')[1]!.body).toMatchObject({ confirmNewPerson: true });
  });
});

describe('recording steps on the candidate page', () => {
  it('only the possible decisions; a reason is needed for Rejected; sent with the version', async () => {
    let now = candidate();
    const { u, sent } = show(`/candidates/${C}`, {
      [`GET /candidates/${C}`]: () => ok(now),
      [`POST /applications/${A}/decision`]: () => {
        now = candidate(
          application({ finalDecision: 'REJECTED', canRecord: false, nextDecisions: [] }),
        );
        return ok(now);
      },
    });
    await u.click(await screen.findByRole('button', { name: 'Decision' }));
    // The offer is not accepted yet: no Joining.
    expect(screen.queryByRole('button', { name: 'Joining' })).toBeNull();
    const form = screen.getByRole('form', { name: 'Record a decision' });
    expect(
      within(within(form).getByLabelText(/Decision/))
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Choose…', 'Selected', 'On hold', 'Rejected', 'Withdrawn']);
    await u.selectOptions(within(form).getByLabelText(/Decision/), 'REJECTED');
    await u.click(within(form).getByRole('button', { name: 'Save' }));
    expect(await within(form).findByText('Please say why')).toBeInTheDocument();
    expect(sent('POST')).toEqual([]);
    await u.type(within(form).getByLabelText(/Remarks/), 'Not enough SQL');
    await u.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(sent('POST')).toEqual([
        {
          path: `/applications/${A}/decision`,
          body: { version: 4, decision: 'REJECTED', remarks: 'Not enough SQL' },
        },
      ]),
    );
    // Closed now: no more buttons.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Screening' })).toBeNull());
  });

  it('schedules an interview with a company interviewer; a round gets result / reschedule / cancel', async () => {
    const withRound = application({
      interviews: [
        {
          id: I,
          round: 1,
          at: '2026-12-03T05:00:00.000Z',
          timeUnknown: false,
          interviewer: 'Dev Manager',
          status: 'SCHEDULED',
          result: 'PENDING_FEEDBACK',
          remarks: null,
        },
      ],
    });
    let now = candidate();
    const { u, sent } = show(`/candidates/${C}`, {
      [`GET /candidates/${C}`]: () => ok(now),
      [`POST /applications/${A}/interviews`]: () => {
        now = candidate(withRound);
        return { status: 201, body: { data: now } };
      },
      [`PATCH /applications/${A}/interviews/${I}`]: () => ok(now),
    });
    await u.click(await screen.findByRole('button', { name: 'Schedule interview' }));
    const form = screen.getByRole('form', { name: 'Schedule an interview' });
    await u.type(within(form).getByLabelText(/Date and time/), '2026-12-10T11:30');
    await u.selectOptions(within(form).getByLabelText(/^Interviewer/), MGR);
    await u.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent('POST')).toHaveLength(1));
    expect(sent('POST')[0]!.body).toMatchObject({
      version: 4,
      interviewerId: MGR,
      scheduledAt: expect.stringMatching(/^2026-12-10T/),
    });

    const round = await screen.findByRole('group', { name: 'Round 1' });
    await u.click(within(round).getByRole('button', { name: 'Result' }));
    const result = screen.getByRole('form', { name: 'Interview result' });
    await u.selectOptions(within(result).getByLabelText(/Result/), 'SELECTED');
    await u.type(within(result).getByLabelText(/Feedback/), 'Strong');
    await u.click(within(result).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(sent('PATCH')).toEqual([
        {
          path: `/applications/${A}/interviews/${I}`,
          body: { version: 4, action: 'RESULT', result: 'SELECTED', remarks: 'Strong' },
        },
      ]),
    );
  });

  it('joining only after the offer was accepted; not joining needs a reason and remarks', async () => {
    const { u, sent } = show(`/candidates/${C}`, {
      [`GET /candidates/${C}`]: () =>
        ok(
          candidate(
            application({
              finalDecision: 'OFFER_ACCEPTED',
              nextDecisions: ['WITHDRAWN'],
              canRecordJoining: true,
            }),
          ),
        ),
      [`POST /applications/${A}/joining`]: () => ok(candidate()),
    });
    await u.click(await screen.findByRole('button', { name: 'Joining' }));
    const form = screen.getByRole('form', { name: 'Record joining' });
    expect(
      within(form).getByText('This fills one position of the requisition.'),
    ).toBeInTheDocument();
    await u.selectOptions(within(form).getByLabelText(/Did the candidate join/), 'NOT_JOINED');
    await u.click(within(form).getByRole('button', { name: 'Save' }));
    expect(await within(form).findByText('Choose a reason')).toBeInTheDocument();
    await u.selectOptions(within(form).getByLabelText(/Reason/), REASON);
    await u.type(within(form).getByLabelText(/Remarks/), 'Took another offer');
    await u.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(sent('POST')[0]!.body).toEqual({
        version: 4,
        status: 'NOT_JOINED',
        nonJoiningReasonId: REASON,
        remarks: 'Took another offer',
      }),
    );
  });

  it('no Joining before the offer; nothing on old data; add to another requisition', async () => {
    const { u, sent } = show(`/candidates/${C}`, {
      [`GET /candidates/${C}`]: () =>
        ok({
          ...candidate(),
          applications: [
            application({
              id: '99999999-dddd-4111-8111-111111111111',
              isLegacy: true,
              canRecord: false,
              nextDecisions: [],
              requisition: null,
              jobRole: 'Old role',
            }),
          ],
        }),
      'GET /applications/options': () => ok(options),
      [`POST /candidates/${C}/applications`]: () => ({ status: 201, body: { data: candidate() } }),
    });
    await screen.findByRole('heading', { name: /Old role/ });
    expect(screen.queryByRole('button', { name: 'Screening' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Joining' })).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Add to a requisition' }));
    await u.selectOptions(await screen.findByLabelText(/Requisition/), REQ);
    await u.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() =>
      expect(sent('POST')).toEqual([
        { path: `/candidates/${C}/applications`, body: { requisitionId: REQ } },
      ]),
    );
  });
});
