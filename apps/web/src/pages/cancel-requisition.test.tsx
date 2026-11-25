/** Level 10A — the requester cancels a requisition. */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { RequisitionDetail } from '@hr/shared';
import { detail, summary } from '../test/fixtures';
import { baseHandlers, devEmployee, fail, fakeApi, ok, renderApp } from '../test/render-app';

const r = detail({ allowedActions: ['CANCEL'] });
const cancelled = detail({
  version: 2,
  recruitmentStatus: 'CANCELLED',
  positionsCancelled: 2,
  history: [
    ...r.history,
    {
      eventType: 'CANCELLED',
      actor: 'Dev Employee',
      remarks: 'Not needed now',
      occurredAt: '2026-11-25T06:00:00.000Z',
    },
  ],
});

function open(first: RequisitionDetail, post = () => ok(cancelled)) {
  let current = first;
  const api = fakeApi({
    ...baseHandlers(),
    [`GET /requisitions/${r.id}`]: () => ok(current),
    [`POST /requisitions/${r.id}/cancel`]: () => post(),
  });
  renderApp(`/requisitions/${r.id}`, { signedInAs: 'DEV-0004' });
  return {
    user: userEvent.setup(),
    sent: () => api.calls.filter((c) => c.method === 'POST').map((c) => c.body),
    change: (next: RequisitionDetail) => (current = next),
  };
}
const start = { name: 'Cancel this requisition' };

describe('cancel a requisition', () => {
  it('asks for a reason first, then shows it as cancelled', async () => {
    const { user, sent } = open(r);
    await user.click(await screen.findByRole('button', start));
    expect(screen.getByText(/cannot be undone/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Yes, cancel it' }));
    expect(await screen.findByText('Reason is required')).toBeInTheDocument();
    expect(sent()).toEqual([]);
    await user.type(screen.getByLabelText(/Reason/), ' Not needed now ');
    await user.click(screen.getByRole('button', { name: 'Yes, cancel it' }));
    expect(await screen.findByText('Cancelled by the requester')).toBeInTheDocument();
    expect(sent()).toEqual([{ reason: 'Not needed now', version: 1 }]);
    expect(screen.queryByRole('button', start)).toBeNull();
    expect(screen.queryByText(/Waiting for manager/)).toBeNull();
    expect(screen.getByText('Dev Manager · Not needed')).toBeInTheDocument();
  });

  it('"Keep it" sends nothing', async () => {
    const { user, sent } = open(r);
    await user.click(await screen.findByRole('button', start));
    await user.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(screen.getByRole('button', start)).toBeInTheDocument();
    expect(sent()).toEqual([]);
  });

  it('not offered when the server does not allow it', async () => {
    open(detail({ allowedActions: ['RESUBMIT'] }));
    await screen.findByRole('heading', { name: 'Software Engineer' });
    expect(screen.queryByRole('button', start)).toBeNull();
  });

  it('the manager decided meanwhile: explains and shows the latest', async () => {
    const { user, change } = open(r, () => {
      change(detail({ version: 2, managerStatus: 'APPROVED', hrStatus: 'PENDING' }));
      return fail(409, 'CONFLICT', 'Your manager has already decided.');
    });
    await user.click(await screen.findByRole('button', start));
    await user.type(screen.getByLabelText(/Reason/), 'x');
    await user.click(screen.getByRole('button', { name: 'Yes, cancel it' }));
    expect((await screen.findAllByText('Waiting for HR')).length).toBeGreaterThan(0);
    expect(screen.getByRole('alert')).toHaveTextContent('already decided');
    expect(screen.queryByRole('button', start)).toBeNull();
  });

  it('a manager acting on an old screen is told that it was cancelled', async () => {
    let current = detail({ allowedActions: ['MANAGER_DECIDE'] });
    fakeApi({
      ...baseHandlers(),
      [`GET /requisitions/${r.id}`]: () => ok(current),
      [`POST /requisitions/${r.id}/manager-decision`]: () => {
        current = cancelled;
        return fail(409, 'CONFLICT', 'The requester cancelled this requisition.');
      },
    });
    renderApp(`/requisitions/${r.id}`, { signedInAs: 'DEV-0004' });
    await userEvent.click(await screen.findByRole('button', { name: 'Approve and send to HR' }));
    expect(await screen.findByText('Cancelled by the requester')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('The requester cancelled');
    expect(screen.queryByRole('button', { name: 'Approve and send to HR' })).toBeNull();
  });

  it('lists show "Cancelled", whatever the manager status was', async () => {
    const items = [
      summary({ recruitmentStatus: 'CANCELLED' }),
      summary({
        id: '99999999-1111-4111-8111-111111111111',
        requestNo: 'HR-2026-0002',
        managerStatus: 'CHANGES_REQUESTED',
        recruitmentStatus: 'CANCELLED',
      }),
    ].map((s) => ({
      ...s,
      requesterName: 'Dev Employee',
      managerCycle: 1,
      requirementReceivedAt: s.createdAt,
    }));
    fakeApi({
      ...baseHandlers({
        ...devEmployee,
        permissions: [...devEmployee.permissions, 'requisition.manager_queue'],
      }),
      'GET /requisitions/manager-queue': () => ok({ items, total: 2, page: 1, pageSize: 20 }),
    });
    renderApp('/approvals?filter=decided', { signedInAs: 'DEV-0004' });
    expect(await screen.findAllByText('Cancelled')).toHaveLength(2);
    expect(screen.queryByText('Changes requested')).toBeNull();
  });
});
