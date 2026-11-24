/** Level 10 — HR's recruitment list and recruitment box. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { CurrentUser, RecruitmentItem, RequisitionDetail } from '@hr/shared';
import { detail, summary } from '../test/fixtures';
import { baseHandlers, devEmployee, fail, fakeApi, ok, renderApp } from '../test/render-app';

const HR_ID = '99999999-1111-4111-8111-111111111111';
const devHr: CurrentUser = {
  ...devEmployee,
  id: HR_ID,
  employeeCode: 'DEV-0002',
  fullName: 'Dev HR',
  roles: ['EMPLOYEE', 'HR'],
  permissions: [
    ...devEmployee.permissions,
    'requisition.hr_queue',
    'requisition.approve_hr',
    'recruitment.manage',
    'requisition.publish',
  ],
};
const approved = { managerStatus: 'APPROVED', hrStatus: 'APPROVED' } as const;
const ready = detail({
  ...approved,
  recruitmentStatus: 'APPROVED_FOR_RECRUITMENT',
  version: 5,
  allowedActions: ['ASSIGN_RECRUITER', 'HOLD', 'CANCEL_POSITIONS'],
});
const started: RequisitionDetail = {
  ...ready,
  recruitmentStatus: 'IN_PROGRESS',
  recruiter: { id: HR_ID, name: 'Dev HR' },
  allowedActions: ['ASSIGN_RECRUITER', 'PUBLISH', 'HOLD', 'CANCEL_POSITIONS'],
};
const emptyPage = () => ok({ items: [], total: 0, page: 1, pageSize: 20 });

function open(r: RequisitionDetail, answer: () => ReturnType<typeof ok> = () => ok(r)) {
  const api = fakeApi({
    ...baseHandlers(devHr),
    'GET /requisitions/hr-queue': emptyPage,
    'GET /requisitions/recruiters': () => ok([{ id: HR_ID, name: 'Dev HR' }]),
    [`GET /requisitions/${r.id}`]: () => ok(r),
    [`POST /requisitions/${r.id}/recruitment-action`]: answer,
  });
  renderApp(`/requisitions/${r.id}`, { signedInAs: 'DEV-0002' });
  return { api, sent: () => api.calls.find((c) => c.method === 'POST')?.body };
}

describe('recruitment list', () => {
  it('shows recruiter, open positions and publishing; HR has the menu item', async () => {
    const item: RecruitmentItem = {
      ...summary({ ...approved, recruitmentStatus: 'IN_PROGRESS', vacancyCount: 5 }),
      requesterName: 'Dev Employee',
      recruiterName: null,
      positionsFilled: 1,
      positionsCancelled: 1,
      isPublished: true,
    };
    fakeApi({
      ...baseHandlers(devHr),
      'GET /requisitions/hr-queue': emptyPage,
      'GET /requisitions/recruitment': () => ok({ items: [item], total: 1, page: 1, pageSize: 20 }),
    });
    renderApp('/recruitment', { signedInAs: 'DEV-0002' });
    const table = await screen.findByRole('table');
    expect(within(table).getByText('3 of 5')).toBeInTheDocument();
    expect(within(table).getByText('Not assigned')).toBeInTheDocument();
    expect(within(table).getByText('Published')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Recruitment' })).toBeInTheDocument();
  });

  it('an employee cannot open it', async () => {
    fakeApi(baseHandlers());
    renderApp('/recruitment', { signedInAs: 'DEV-0004' });
    expect(await screen.findByText(/don’t have access/)).toBeInTheDocument();
  });
});

describe('recruitment box', () => {
  it('assigning a recruiter needs a choice, then sends it with the version seen', async () => {
    const { api, sent } = open(ready, () => ok(started));
    await userEvent.click(await screen.findByRole('button', { name: 'Assign' }));
    expect(screen.getByText('Choose a recruiter')).toBeInTheDocument();
    expect(api.calls.some((c) => c.method === 'POST')).toBe(false);

    await screen.findByRole('option', { name: 'Dev HR' });
    await userEvent.selectOptions(screen.getByLabelText('Assign a recruiter'), 'Dev HR');
    await userEvent.click(screen.getByRole('button', { name: 'Assign' }));
    expect(
      await screen.findByRole('button', { name: 'Publish for referrals' }),
    ).toBeInTheDocument();
    expect(sent()).toEqual({ action: 'ASSIGN_RECRUITER', recruiterId: HR_ID, version: 5 });
  });

  it('publishing shows the new state', async () => {
    const { sent } = open(started, () =>
      ok({ ...started, isPublished: true, allowedActions: ['UNPUBLISH'] }),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Publish for referrals' }));
    expect(await screen.findByText('Published for referrals')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop publishing' })).toBeInTheDocument();
    expect(sent()).toEqual({ action: 'PUBLISH', version: 5 });
  });

  it('cancelling positions asks how many and why before sending', async () => {
    const { api, sent } = open(started);
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel positions' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel positions' }));
    expect(screen.getByText('Please say why the positions are cancelled')).toBeInTheDocument();
    expect(api.calls.some((c) => c.method === 'POST')).toBe(false);

    const count = screen.getByLabelText(/How many positions/);
    await userEvent.clear(count);
    await userEvent.type(count, '2');
    expect(screen.getByText(/cancels every open position/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Reason/), 'Project stopped');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel positions' }));
    await waitFor(() =>
      expect(sent()).toEqual({
        action: 'CANCEL_POSITIONS',
        count: 2,
        reason: 'Project stopped',
        version: 5,
      }),
    );
  });

  it('shows a server problem next to the right field', async () => {
    open(started, () =>
      fail(400, 'VALIDATION_ERROR', 'Some fields are missing or invalid', [
        { path: 'count', message: 'Only 1 position is still open' },
      ]),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel positions' }));
    await userEvent.type(screen.getByLabelText(/Reason/), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel positions' }));
    expect(await screen.findByText('Only 1 position is still open')).toBeInTheDocument();
  });

  it('someone without recruitment actions never sees the box', async () => {
    const r = { ...started, allowedActions: [] };
    fakeApi({ ...baseHandlers(), [`GET /requisitions/${r.id}`]: () => ok(r) });
    renderApp(`/requisitions/${r.id}`, { signedInAs: 'DEV-0004' });
    await screen.findByRole('heading', { name: 'Software Engineer' });
    expect(screen.queryByRole('heading', { name: 'Recruitment' })).not.toBeInTheDocument();
  });
});
