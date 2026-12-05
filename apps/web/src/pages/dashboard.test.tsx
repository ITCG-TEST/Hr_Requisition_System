/** Level 7 — the employee dashboard and the role-based menu. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { summary } from '../test/fixtures';
import { baseHandlers, fakeApi, ok, renderApp } from '../test/render-app';

const counts = {
  total: 3,
  needsYourAction: 1,
  waitingForManager: 1,
  waitingForHr: 0,
  inRecruitment: 1,
  closed: 0,
};

describe('employee dashboard', () => {
  it('shows the summary tiles and my requisitions with plain-language statuses', async () => {
    fakeApi({
      ...baseHandlers(),
      'GET /requisitions/mine/summary': () => ok(counts),
      'GET /requisitions/mine': () =>
        ok({
          items: [
            summary(),
            summary({ id: '2', requestNo: 'HR-2026-0002', managerStatus: 'CHANGES_REQUESTED' }),
            summary({
              id: '3',
              requestNo: 'HR-2026-0003',
              managerStatus: 'APPROVED',
              hrStatus: 'APPROVED',
              recruitmentStatus: 'IN_PROGRESS',
              positionsFilled: 1,
            }),
          ],
          total: 3,
          page: 1,
          pageSize: 10,
        }),
    });
    renderApp('/', { signedInAs: 'DEV-0004' });

    expect(await screen.findByRole('heading', { name: /^Welcome back, Dev!/ })).toBeInTheDocument();
    expect(screen.getByText('My dashboard', { selector: 'p' })).toBeInTheDocument();
    const tiles = screen.getByRole('region', { name: 'Summary' });
    await waitFor(() =>
      expect(within(tiles).getByText('Need your action').nextSibling).toHaveTextContent('1'),
    );

    const table = await screen.findByRole('table');
    expect(within(table).getByRole('link', { name: 'HR-2026-0001' })).toHaveAttribute(
      'href',
      '/requisitions/11111111-1111-4111-8111-111111111111',
    );
    expect(within(table).getByText('Waiting for manager')).toBeInTheDocument();
    expect(within(table).getByText('Changes requested')).toBeInTheDocument();
    expect(within(table).getByText('Hiring in progress')).toBeInTheDocument();
    expect(within(table).getByText('1 of 2 filled')).toBeInTheDocument();
  });

  it('an employee only sees the employee menu (no Manager or HR sections)', async () => {
    fakeApi({
      ...baseHandlers(),
      'GET /requisitions/mine/summary': () => ok(counts),
      'GET /requisitions/mine': () => ok({ items: [], total: 0, page: 1, pageSize: 10 }),
    });
    renderApp('/', { signedInAs: 'DEV-0004' });
    const menu = await screen.findByRole('navigation', { name: 'Main menu' });
    const links = within(menu)
      .getAllByRole('link')
      .map((l) => l.textContent);
    expect(links).toEqual([
      'My dashboard',
      'Raise requisition',
      'Open opportunities',
      'My referrals',
    ]);
    expect(within(menu).queryByText(/HR/)).not.toBeInTheDocument();
    expect(within(menu).queryByText(/Approvals/)).not.toBeInTheDocument();
  });

  it('the filter asks the API for that filter and is kept in the address bar', async () => {
    const api = fakeApi({
      ...baseHandlers(),
      'GET /requisitions/mine/summary': () => ok(counts),
      'GET /requisitions/mine': ({ url }) =>
        ok({ items: [], total: 0, page: Number(url.searchParams.get('page')), pageSize: 10 }),
    });
    const { router } = renderApp('/', { signedInAs: 'DEV-0004' });
    await userEvent.click(await screen.findByRole('button', { name: 'Closed' }));
    await waitFor(() => expect(router.state.location.search).toBe('?filter=closed'));
    await waitFor(() => expect(api.calls.some((c) => c.path === '/requisitions/mine')).toBe(true));
    expect(await screen.findByText('No closed requisitions.')).toBeInTheDocument();
  });

  it('an empty dashboard invites the first requisition', async () => {
    fakeApi({
      ...baseHandlers(),
      'GET /requisitions/mine/summary': () => ok({ ...counts, total: 0 }),
      'GET /requisitions/mine': () => ok({ items: [], total: 0, page: 1, pageSize: 10 }),
    });
    renderApp('/', { signedInAs: 'DEV-0004' });
    expect(
      await screen.findByRole('link', { name: 'Raise your first requisition' }),
    ).toHaveAttribute('href', '/requisitions/new');
  });
});
