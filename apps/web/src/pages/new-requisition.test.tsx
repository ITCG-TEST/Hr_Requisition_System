/** Level 7 — the "Raise a requisition" form. */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { detail, formOptions } from '../test/fixtures';
import { baseHandlers, fail, fakeApi, ok, renderApp } from '../test/render-app';

const options = formOptions();

async function fillValidForm() {
  const user = userEvent.setup();
  await user.selectOptions(await screen.findByLabelText(/Job role/), 'Software Engineer');
  await user.selectOptions(screen.getByLabelText(/Domain/), 'Software Development (DEV)');
  await user.selectOptions(screen.getByLabelText(/Employment type/), 'Full-time');
  await user.clear(screen.getByLabelText(/Number of vacancies/));
  await user.type(screen.getByLabelText(/Number of vacancies/), '2');
  await user.click(screen.getByLabelText('High'));
  await user.type(screen.getByLabelText(/Minimum experience/), '3');
  await user.type(screen.getByLabelText(/Maximum experience/), '6');
  await user.type(screen.getByLabelText(/Budget from/), '1200000');
  await user.type(screen.getByLabelText(/Reason for hiring/), 'Client portal project');
  await user.type(screen.getByLabelText(/Job description/), 'Build the portal');
  await user.type(screen.getByLabelText(/Required skills/), 'TypeScript{Enter}React{Enter}');
  return user;
}

describe('raise a requisition', () => {
  it('fills in the requester, department and manager for you', async () => {
    fakeApi({ ...baseHandlers(), 'GET /requisitions/form-options': () => ok(options) });
    renderApp('/requisitions/new', { signedInAs: 'DEV-0004' });
    expect(await screen.findByLabelText('Reporting manager')).toHaveValue('Dev Manager');
    expect(screen.getByLabelText('Department')).toHaveValue('Engineering (DEV)');
    expect(screen.getByLabelText('Date')).toHaveValue('23 Nov 2026');
    // The only location is pre-selected.
    expect(screen.getByLabelText(/Location/)).toHaveValue(options.locations[0]!.id);
  });

  it('shows what is missing before anything is sent', async () => {
    const api = fakeApi({ ...baseHandlers(), 'GET /requisitions/form-options': () => ok(options) });
    renderApp('/requisitions/new', { signedInAs: 'DEV-0004' });
    await userEvent.click(await screen.findByRole('button', { name: 'Submit to manager' }));
    expect(await screen.findByText('Choose a job role')).toBeInTheDocument();
    expect(screen.getByText('Add at least one skill')).toBeInTheDocument();
    expect(screen.getByText('Reason for hiring is required')).toBeInTheDocument();
    expect(screen.getByText('Please correct the highlighted fields.')).toBeInTheDocument();
    expect(api.calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('checks experience range on the spot', async () => {
    fakeApi({ ...baseHandlers(), 'GET /requisitions/form-options': () => ok(options) });
    renderApp('/requisitions/new', { signedInAs: 'DEV-0004' });
    const user = await fillValidForm();
    await user.clear(screen.getByLabelText(/Maximum experience/));
    await user.type(screen.getByLabelText(/Maximum experience/), '1');
    await user.click(screen.getByRole('button', { name: 'Submit to manager' }));
    expect(
      await screen.findByText('Maximum experience must be at least the minimum'),
    ).toBeInTheDocument();
  });

  it('submits clean values and opens the new requisition with a confirmation', async () => {
    const created = detail({
      id: '99999999-9999-4999-8999-999999999999',
      requestNo: 'HR-2026-0042',
    });
    const api = fakeApi({
      ...baseHandlers(),
      'GET /requisitions/form-options': () => ok(options),
      'POST /requisitions': () => ({ status: 201, body: { data: created } }),
      [`GET /requisitions/${created.id}`]: () => ok(created),
    });
    const { router } = renderApp('/requisitions/new', { signedInAs: 'DEV-0004' });
    const user = await fillValidForm();
    await user.click(screen.getByRole('button', { name: 'Submit to manager' }));

    await waitFor(() => expect(router.state.location.pathname).toBe(`/requisitions/${created.id}`));
    expect(
      await screen.findByText('Requisition HR-2026-0042 has been sent to Dev Manager'),
    ).toBeInTheDocument();

    const post = api.calls.find((c) => c.method === 'POST');
    expect(post?.body).toMatchObject({
      jobRoleId: options.jobRoles[0]!.id,
      vacancyCount: 2,
      priority: 'HIGH',
      hiringType: 'NEW_POSITION',
      minExperienceYears: 3,
      maxExperienceYears: 6,
      salaryBudgetMin: 1200000,
      salaryBudgetMax: null,
      requiredSkills: ['TypeScript', 'React'],
    });
  });

  it('shows a problem the server found next to the right field', async () => {
    fakeApi({
      ...baseHandlers(),
      'GET /requisitions/form-options': () => ok(options),
      'POST /requisitions': () =>
        fail(400, 'VALIDATION_ERROR', 'Some fields are missing or invalid', [
          { path: 'jobRoleId', message: 'This job role is not available' },
        ]),
    });
    renderApp('/requisitions/new', { signedInAs: 'DEV-0004' });
    const user = await fillValidForm();
    await user.click(screen.getByRole('button', { name: 'Submit to manager' }));
    expect(await screen.findByText('This job role is not available')).toBeInTheDocument();
    expect(screen.getByLabelText(/Job role/)).toHaveAttribute('aria-invalid', 'true');
  });

  it('explains up front and disables submit when there is no reporting manager', async () => {
    fakeApi({
      ...baseHandlers(),
      'GET /requisitions/form-options': () =>
        ok(
          formOptions({
            requester: {
              fullName: 'Dev Employee Without Manager',
              department: { id: 'd', name: 'Engineering (DEV)' },
              manager: null,
            },
            blockers: [
              'You have no reporting manager in the HR system, so nobody could approve your request. Please contact HR.',
            ],
          }),
        ),
    });
    renderApp('/requisitions/new', { signedInAs: 'DEV-0006' });
    expect(await screen.findByText('You can’t raise a requisition yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit to manager' })).toBeDisabled();
    expect(screen.getByLabelText('Reporting manager')).toHaveValue('Not set');
  });
});
