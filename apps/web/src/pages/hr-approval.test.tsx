/** Level 9 — HR approvals and the requester answering HR's question. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { CurrentUser, HrQueueItem } from '@hr/shared';
import { detail, formOptions, summary } from '../test/fixtures';
import { baseHandlers, devEmployee, fakeApi, ok, renderApp } from '../test/render-app';

const devHr: CurrentUser = {
  ...devEmployee,
  id: 'u2',
  employeeCode: 'DEV-0002',
  fullName: 'Dev HR',
  designation: 'HR Executive',
  managerId: null,
  roles: ['EMPLOYEE', 'HR'],
  permissions: [
    ...devEmployee.permissions,
    'requisition.hr_queue',
    'requisition.approve_hr',
    'recruitment.manage',
  ],
};

const withHr = detail({
  managerStatus: 'APPROVED',
  hrStatus: 'PENDING',
  allowedActions: ['HR_DECIDE'],
  version: 4,
});
const item = (overrides: Partial<HrQueueItem> = {}): HrQueueItem => ({
  ...summary({ managerStatus: 'APPROVED', hrStatus: 'PENDING' }),
  requesterName: 'Dev Employee',
  managerName: 'Dev Manager',
  hrCycle: 1,
  ...overrides,
});
const page = (items: unknown[]) => ok({ items, total: items.length, page: 1, pageSize: 20 });

describe('HR approvals', () => {
  it('HR sees the HR menu with the number waiting, and the queue', async () => {
    fakeApi({
      ...baseHandlers(devHr),
      'GET /requisitions/hr-queue': () =>
        page([item(), item({ id: '2', requestNo: 'HR-2026-0002', hrCycle: 2 })]),
    });
    renderApp('/hr-approvals', { signedInAs: 'DEV-0002' });

    const menu = await screen.findByRole('navigation', { name: 'Main menu' });
    await waitFor(() =>
      expect(within(menu).getByRole('link', { name: /HR approvals/ })).toHaveTextContent(
        '2 waiting',
      ),
    );
    expect(within(menu).queryByRole('link', { name: /^Approvals/ })).not.toBeInTheDocument();

    const table = await screen.findByRole('table');
    expect(within(table).getAllByText('Dev Manager')).toHaveLength(2);
    expect(within(table).getByText('answered')).toBeInTheDocument();
  });

  it('asking a question needs the question; approving sends the version seen', async () => {
    const api = fakeApi({
      ...baseHandlers(devHr),
      [`GET /requisitions/${withHr.id}`]: () => ok(withHr),
      [`POST /requisitions/${withHr.id}/hr-decision`]: () =>
        ok({
          ...withHr,
          hrStatus: 'APPROVED',
          recruitmentStatus: 'APPROVED_FOR_RECRUITMENT',
          allowedActions: [],
          version: 5,
        }),
      'GET /requisitions/hr-queue': () => page([]),
    });
    renderApp(`/requisitions/${withHr.id}`, { signedInAs: 'DEV-0002' });

    expect(await screen.findByRole('heading', { name: 'HR decision' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to HR approvals' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Ask requester a question' }));
    expect(screen.getByText('Please write your question for the requester')).toBeInTheDocument();
    expect(api.calls.some((c) => c.method === 'POST')).toBe(false);

    await userEvent.click(screen.getByRole('button', { name: 'Approve for recruitment' }));
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'HR decision' })).not.toBeInTheDocument(),
    );
    expect(screen.getAllByText('Approved').length).toBeGreaterThan(0);
    const post = api.calls.find((c) => c.method === 'POST');
    expect(post?.path).toBe(`/requisitions/${withHr.id}/hr-decision`);
    expect(post?.body).toEqual({ decision: 'APPROVED', version: 4 });
  });
});

describe('requester answers HR’s question → back to HR only', () => {
  const asked = detail({
    managerStatus: 'APPROVED',
    hrStatus: 'CLARIFICATION_REQUIRED',
    allowedActions: ['RESUBMIT'],
    version: 6,
    approvals: [
      {
        stage: 'MANAGER',
        cycle: 1,
        decision: 'APPROVED',
        actor: 'Dev Manager',
        remarks: null,
        decidedAt: '2026-11-23T07:00:00.000Z',
      },
      {
        stage: 'HR',
        cycle: 1,
        decision: 'CLARIFICATION_REQUIRED',
        actor: 'Dev HR',
        remarks: 'Is this a replacement?',
        decidedAt: '2026-11-23T08:00:00.000Z',
      },
    ],
  });

  it('shows HR’s question and offers to answer it', async () => {
    fakeApi({ ...baseHandlers(), [`GET /requisitions/${asked.id}`]: () => ok(asked) });
    renderApp(`/requisitions/${asked.id}`, { signedInAs: 'DEV-0004' });
    expect(await screen.findByText('HR asked a question (Dev HR)')).toBeInTheDocument();
    expect(screen.getByText('“Is this a replacement?”')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Edit and resubmit to HR' })).toBeInTheDocument();
  });

  it('the answer is sent with the resubmission to HR', async () => {
    const api = fakeApi({
      ...baseHandlers(),
      [`GET /requisitions/${asked.id}`]: () => ok(asked),
      'GET /requisitions/form-options': () => ok(formOptions()),
      [`PUT /requisitions/${asked.id}`]: () =>
        ok({ ...asked, hrStatus: 'PENDING', allowedActions: [], version: 7 }),
    });
    renderApp(`/requisitions/${asked.id}/edit`, { signedInAs: 'DEV-0004' });

    expect(await screen.findByText(/it goes back to HR for another review/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Your answer to HR'), 'Yes, replacing Priya.');
    await userEvent.click(screen.getByRole('button', { name: 'Resubmit to HR' }));

    expect(
      await screen.findByText(`${asked.requestNo} has been sent back to HR`),
    ).toBeInTheDocument();
    const put = api.calls.find((c) => c.method === 'PUT');
    expect(put?.body).toMatchObject({ responseNote: 'Yes, replacing Priya.', version: 6 });
  });
});
