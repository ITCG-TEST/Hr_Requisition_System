/** D1A — the Lists page. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { CurrentUser, ListItem } from '@hr/shared';
import { baseHandlers, devEmployee, fail, fakeApi, ok, renderApp } from '../test/render-app';

const hr: CurrentUser = {
  ...devEmployee,
  permissions: [...devEmployee.permissions, 'admin.recruitment_lists'],
};
const id = (n: number) => `${n}0000000-aaaa-4111-8111-111111111111`;
const option = (n: number, name: string, extra: Partial<ListItem> = {}): ListItem => ({
  id: id(n),
  name,
  isActive: true,
  locked: false,
  ...extra,
});
const start = [
  option(1, 'LinkedIn'),
  option(2, 'Employee Referral', { locked: true }),
  option(3, 'Old Portal', { isActive: false }),
];

function open(path = '/lists', handlers: Parameters<typeof fakeApi>[0] = {}) {
  const api = fakeApi({
    ...baseHandlers(hr),
    'GET /lists/sources': () => ok(start),
    'GET /lists/domains': () => ok([option(5, 'Sales')]),
    ...handlers,
  });
  const { router } = renderApp(path, { signedInAs: 'DEV-0004' });
  const sent = () =>
    api.calls
      .filter((c) => c.method !== 'GET')
      .map((c) => ({ call: `${c.method} ${c.path}`, body: c.body }));
  return { user: userEvent.setup(), sent, router, api };
}
const names = () =>
  within(screen.getByRole('list', { name: 'Sources' }))
    .getAllByRole('listitem')
    .map((li) => li.textContent?.replace(/(Hidden|Used by the system|Rename|Hide|Show)/g, ''));

describe('who sees it', () => {
  it('HR and Admin have the menu item', async () => {
    open();
    expect(await screen.findByRole('link', { name: 'Lists' })).toHaveAttribute('aria-current');
  });

  it('others have no menu item, and nothing is asked from the server', async () => {
    const api = fakeApi(baseHandlers());
    renderApp('/lists', { signedInAs: 'DEV-0004' });
    await screen.findByRole('navigation', { name: 'Main menu' });
    expect(screen.queryByRole('link', { name: 'Lists' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Lists' })).toBeNull();
    expect(api.calls.some((c) => c.path.startsWith('/lists'))).toBe(false);
  });
});

describe('the list', () => {
  it('shows hidden and system options; a system option can only be moved', async () => {
    open();
    const list = await screen.findByRole('list', { name: 'Sources' });
    const [first, system, hidden] = within(list).getAllByRole('listitem');
    expect(within(first!).getByRole('button', { name: 'Hide LinkedIn' })).toBeInTheDocument();
    expect(system).toHaveTextContent('Used by the system');
    expect(within(system!).queryByRole('button', { name: /Rename|Hide|Show/ })).toBeNull();
    expect(hidden).toHaveTextContent('Hidden');
    expect(within(hidden!).getByRole('button', { name: 'Show Old Portal' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Move LinkedIn up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move Old Portal down' })).toBeDisabled();
  });

  it('switches lists, with the choice in the address', async () => {
    const { user, router } = open();
    await user.click(await screen.findByRole('button', { name: 'Domains' }));
    expect(await screen.findByText('Sales')).toBeInTheDocument();
    expect(router.state.location.search).toBe('?list=domains');
  });

  it('a mistyped address shows the first list; a server problem is explained', async () => {
    open('/lists?list=users', {
      'GET /lists/sources': () => fail(503, 'SERVICE_UNAVAILABLE', 'Service unavailable'),
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('Service unavailable');
  });
});

describe('changing', () => {
  it('adds; an empty name is not sent; a refusal is shown at the field and the text is kept', async () => {
    let n = 0;
    const { user, sent } = open('/lists', {
      'POST /lists/sources': () =>
        ++n === 1
          ? fail(400, 'VALIDATION_ERROR', 'Invalid', [
              { path: 'name', message: '“LinkedIn” is already in the list' },
            ])
          : { status: 201, body: { data: [...start, option(4, 'Campus')] } },
    });
    const box = await screen.findByLabelText('Add an option');
    await user.type(box, '  {Enter}');
    expect(await screen.findByText('Please write a name')).toBeInTheDocument();
    expect(sent()).toEqual([]);
    await user.clear(box);
    await user.type(box, 'linkedin{Enter}');
    expect(await screen.findByText(/already in the list/)).toBeInTheDocument();
    expect(box).toHaveValue('linkedin');
    await user.clear(box);
    await user.type(box, 'Campus{Enter}');
    expect(await screen.findByText('Campus')).toBeInTheDocument();
    expect(box).toHaveValue('');
    expect(screen.queryByText(/already in the list/)).toBeNull();
    expect(sent().map((s) => s.body)).toEqual([{ name: 'linkedin' }, { name: 'Campus' }]);
  });

  it('renames with what was seen; "Go back" sends nothing', async () => {
    const { user, sent } = open('/lists', {
      [`PATCH /lists/sources/${id(1)}`]: () => ok([option(1, 'LinkedIn Jobs'), ...start.slice(1)]),
    });
    await user.click(await screen.findByRole('button', { name: 'Rename LinkedIn' }));
    await user.click(screen.getByRole('button', { name: 'Go back' }));
    await user.click(screen.getByRole('button', { name: 'Rename LinkedIn' }));
    const box = screen.getByLabelText('New name for LinkedIn');
    expect(box).toHaveValue('LinkedIn');
    await user.type(box, ' Jobs');
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByText('LinkedIn Jobs')).toBeInTheDocument();
    expect(sent()).toEqual([
      {
        call: `PATCH /lists/sources/${id(1)}`,
        body: { name: 'LinkedIn Jobs', seen: { name: 'LinkedIn', isActive: true } },
      },
    ]);
  });

  it('hides and shows', async () => {
    const { user, sent } = open('/lists', {
      [`PATCH /lists/sources/${id(1)}`]: () => ok([{ ...start[0]!, isActive: false }]),
      [`PATCH /lists/sources/${id(3)}`]: () => ok(start),
    });
    await user.click(await screen.findByRole('button', { name: 'Show Old Portal' }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    await user.click(await screen.findByRole('button', { name: 'Hide LinkedIn' }));
    expect(await screen.findByRole('button', { name: 'Show LinkedIn' })).toBeInTheDocument();
    expect(sent().map((s) => s.body)).toEqual([
      { isActive: true, seen: { name: 'Old Portal', isActive: false } },
      { isActive: false, seen: { name: 'LinkedIn', isActive: true } },
    ]);
  });

  it('moves one place, sending the order before and after', async () => {
    const { user, sent } = open('/lists', {
      'PUT /lists/sources/order': () => ok([start[1], start[0], start[2]]),
    });
    await user.click(await screen.findByRole('button', { name: 'Move LinkedIn down' }));
    await waitFor(() => expect(names()).toEqual(['Employee Referral', 'LinkedIn', 'Old Portal']));
    expect(sent()).toEqual([
      {
        call: 'PUT /lists/sources/order',
        body: { seen: [id(1), id(2), id(3)], order: [id(2), id(1), id(3)] },
      },
    ]);
  });

  it('someone else changed it: says so and shows the latest', async () => {
    let current = start;
    const { user } = open('/lists', {
      'GET /lists/sources': () => ok(current),
      [`PATCH /lists/sources/${id(1)}`]: () => {
        current = [option(1, 'LinkedIn Premium')];
        return fail(409, 'CONFLICT', 'This list was changed by someone else.');
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Hide LinkedIn' }));
    expect(await screen.findByText('LinkedIn Premium')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('changed by someone else');
  });
});

describe('company lists (A2)', () => {
  const admin: CurrentUser = {
    ...devEmployee,
    employeeCode: 'DEV-0001',
    permissions: [...devEmployee.permissions, 'admin.recruitment_lists', 'admin.master_data'],
  };
  it('HR sees only the recruitment lists', async () => {
    open();
    const group = await screen.findByRole('group', { name: 'List' });
    expect(
      within(group)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Sources', 'Domains', 'Designations']);
  });

  it('Admin also sees the company lists; departments have no up / down buttons', async () => {
    fakeApi({
      ...baseHandlers(admin),
      'GET /lists/departments': () => ok([option(7, 'Engineering'), option(8, 'Finance')]),
      'GET /lists/locations': () => ok([option(9, 'Ahmedabad'), option(6, 'Pune')]),
    });
    renderApp('/lists?list=departments', { signedInAs: 'DEV-0001' });
    const group = await screen.findByRole('group', { name: 'List' });
    expect(within(group).getAllByRole('button')).toHaveLength(9);
    expect(await screen.findByText('Engineering')).toBeInTheDocument();
    expect(screen.getByText(/Always shown A to Z/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Move Engineering up' })).toBeNull();
    await userEvent.setup().click(within(group).getByRole('button', { name: 'Locations' }));
    expect(await screen.findByRole('button', { name: 'Move Pune down' })).toBeInTheDocument();
  });
});
