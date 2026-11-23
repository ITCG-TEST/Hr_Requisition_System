/** Level 8 — the manager's approvals and the employee's edit-and-resubmit. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { CurrentUser } from '@hr/shared';
import { detail, formOptions, summary } from '../test/fixtures';
import { baseHandlers, devEmployee, fail, fakeApi, ok, renderApp } from '../test/render-app';

const devManager: CurrentUser = {
  ...devEmployee,
  id: 'u3',
  employeeCode: 'DEV-0003',
  fullName: 'Dev Manager',
  designation: 'Engineering Manager',
  managerId: null,
  roles: ['EMPLOYEE', 'MANAGER'],
  permissions: [...devEmployee.permissions, 'requisition.manager_queue'],
};

const pending = detail({ allowedActions: ['MANAGER_DECIDE'], version: 3 });
const queueItem = {
  ...summary(),
  requesterName: 'Dev Employee',
  managerCycle: 1,
  requirementReceivedAt: pending.requirementReceivedAt,
};
const queue = (items: unknown[]) => ok({ items, total: items.length, page: 1, pageSize: 20 });

describe('manager approvals', () => {
  it('the menu shows Approvals with the number waiting; the queue lists them', async () => {
    fakeApi({
      ...baseHandlers(devManager),
      'GET /requisitions/manager-queue': () =>
        queue([queueItem, { ...queueItem, id: '2', requestNo: 'HR-2026-0002', managerCycle: 2 }]),
    });
    renderApp('/approvals', { signedInAs: 'DEV-0003' });

    const menu = await screen.findByRole('navigation', { name: 'Main menu' });
    const approvals = within(menu).getByRole('link', { name: /Approvals/ });
    await waitFor(() => expect(approvals).toHaveTextContent('2 waiting'));

    const table = await screen.findByRole('table');
    expect(within(table).getByRole('link', { name: 'HR-2026-0001' })).toBeInTheDocument();
    expect(within(table).getAllByText('Dev Employee')).toHaveLength(2);
    expect(within(table).getByText('resubmitted')).toBeInTheDocument();
  });

  it('rejecting without remarks is stopped before anything is sent', async () => {
    const api = fakeApi({
      ...baseHandlers(devManager),
      [`GET /requisitions/${pending.id}`]: () => ok(pending),
    });
    renderApp(`/requisitions/${pending.id}`, { signedInAs: 'DEV-0003' });
    await userEvent.click(await screen.findByRole('button', { name: 'Reject' }));
    expect(screen.getByText('Please say why you are rejecting it')).toBeInTheDocument();
    expect(screen.getByLabelText(/Remarks/)).toHaveAttribute('aria-invalid', 'true');
    expect(api.calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('approving sends the decision with the version seen, then shows the new status', async () => {
    const api = fakeApi({
      ...baseHandlers(devManager),
      [`GET /requisitions/${pending.id}`]: () => ok(pending),
      [`POST /requisitions/${pending.id}/manager-decision`]: () =>
        ok(
          detail({
            managerStatus: 'APPROVED',
            hrStatus: 'PENDING',
            allowedActions: [],
            version: 4,
          }),
        ),
      'GET /requisitions/manager-queue': () => queue([]),
    });
    renderApp(`/requisitions/${pending.id}`, { signedInAs: 'DEV-0003' });
    await userEvent.type(await screen.findByLabelText(/Remarks/), 'Go ahead');
    await userEvent.click(screen.getByRole('button', { name: 'Approve and send to HR' }));

    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Approve and send to HR' }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getAllByText('Waiting for HR').length).toBeGreaterThan(0);
    const post = api.calls.find((c) => c.method === 'POST');
    expect(post?.body).toEqual({ decision: 'APPROVED', remarks: 'Go ahead', version: 3 });
  });

  it('if someone else changed it meanwhile, says so', async () => {
    fakeApi({
      ...baseHandlers(devManager),
      [`GET /requisitions/${pending.id}`]: () => ok(pending),
      [`POST /requisitions/${pending.id}/manager-decision`]: () =>
        fail(
          409,
          'CONFLICT',
          'This requisition was changed by someone else while you were looking at it. Please reload and try again.',
        ),
    });
    renderApp(`/requisitions/${pending.id}`, { signedInAs: 'DEV-0003' });
    await userEvent.click(await screen.findByRole('button', { name: 'Approve and send to HR' }));
    expect(await screen.findByText(/changed by someone else/)).toBeInTheDocument();
  });

  it('the requester never sees the decision box', async () => {
    fakeApi({
      ...baseHandlers(),
      [`GET /requisitions/${pending.id}`]: () => ok({ ...pending, allowedActions: [] }),
    });
    renderApp(`/requisitions/${pending.id}`, { signedInAs: 'DEV-0004' });
    expect(await screen.findByRole('heading', { name: 'Software Engineer' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Your decision' })).not.toBeInTheDocument();
  });
});

describe('changes requested → edit and resubmit', () => {
  const asked = detail({
    managerStatus: 'CHANGES_REQUESTED',
    allowedActions: ['RESUBMIT'],
    version: 2,
    vacancyCount: 1,
    approvals: [
      {
        stage: 'MANAGER',
        cycle: 1,
        decision: 'CHANGES_REQUESTED',
        actor: 'Dev Manager',
        remarks: 'Please make it 2 vacancies',
        decidedAt: '2026-11-23T07:00:00.000Z',
      },
    ],
  });

  it('the requester sees the manager’s remarks and an Edit button', async () => {
    fakeApi({ ...baseHandlers(), [`GET /requisitions/${asked.id}`]: () => ok(asked) });
    renderApp(`/requisitions/${asked.id}`, { signedInAs: 'DEV-0004' });
    expect(await screen.findByText('Dev Manager asked for changes')).toBeInTheDocument();
    expect(screen.getByText('“Please make it 2 vacancies”')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Edit and resubmit to Dev Manager' })).toHaveAttribute(
      'href',
      `/requisitions/${asked.id}/edit`,
    );
  });

  it('the edit form is filled in; resubmitting sends the changes with the version', async () => {
    const api = fakeApi({
      ...baseHandlers(),
      [`GET /requisitions/${asked.id}`]: () => ok(asked),
      'GET /requisitions/form-options': () =>
        ok(
          formOptions({
            jobRoles: [{ id: '22222222-2222-4222-8222-222222222222', name: 'Software Engineer' }],
            locations: [{ id: '33333333-3333-4333-8333-333333333333', name: 'Head Office (DEV)' }],
            domains: [
              { id: '44444444-4444-4444-8444-444444444444', name: 'Software Development (DEV)' },
            ],
            employmentTypes: [{ id: '55555555-5555-4555-8555-555555555555', name: 'Full-time' }],
          }),
        ),
      [`PUT /requisitions/${asked.id}`]: () =>
        ok({ ...asked, managerStatus: 'PENDING', allowedActions: [], vacancyCount: 2, version: 3 }),
    });
    const { router } = renderApp(`/requisitions/${asked.id}/edit`, { signedInAs: 'DEV-0004' });

    expect(
      await screen.findByRole('heading', { name: `Edit and resubmit ${asked.requestNo}` }),
    ).toBeInTheDocument();
    const vacancies = screen.getByLabelText(/Number of vacancies/);
    expect(vacancies).toHaveValue(1);
    expect(screen.getByLabelText(/Reason for hiring/)).toHaveValue(asked.reasonForHiring);

    await userEvent.clear(vacancies);
    await userEvent.type(vacancies, '2');
    await userEvent.click(screen.getByRole('button', { name: 'Resubmit to manager' }));

    await waitFor(() => expect(router.state.location.pathname).toBe(`/requisitions/${asked.id}`));
    expect(
      await screen.findByText(`${asked.requestNo} has been sent back to Dev Manager`),
    ).toBeInTheDocument();
    const put = api.calls.find((c) => c.method === 'PUT');
    expect(put?.body).toMatchObject({
      vacancyCount: 2,
      version: 2,
      jobRoleId: '22222222-2222-4222-8222-222222222222',
      requiredSkills: ['TypeScript', 'React'],
    });
  });

  it('the edit page explains when it is no longer waiting for changes', async () => {
    fakeApi({
      ...baseHandlers(),
      [`GET /requisitions/${asked.id}`]: () => ok({ ...asked, allowedActions: [] }),
      'GET /requisitions/form-options': () => ok(formOptions()),
    });
    renderApp(`/requisitions/${asked.id}/edit`, { signedInAs: 'DEV-0004' });
    expect(
      await screen.findByRole('heading', { name: `${asked.requestNo} can’t be edited now` }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resubmit to manager' })).not.toBeInTheDocument();
  });
});
