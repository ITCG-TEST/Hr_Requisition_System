/** Level 7 — signing in, being sent to sign-in, and signing out. */
import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { DevUserOption, Role } from '@hr/shared';
import { baseHandlers, devEmployee, fakeApi, fail, ok, renderApp } from '../test/render-app';

const emptyDashboard = {
  'GET /requisitions/mine/summary': () =>
    ok({
      total: 0,
      needsYourAction: 0,
      waitingForManager: 0,
      waitingForHr: 0,
      inRecruitment: 0,
      closed: 0,
    }),
  'GET /requisitions/mine': () => ok({ items: [], total: 0, page: 1, pageSize: 10 }),
};

describe('sign-in', () => {
  it('a signed-out visitor is sent to sign-in, then back to the page they wanted', async () => {
    let signedIn = false;
    const api = fakeApi({
      ...baseHandlers(),
      'GET /auth/me': () =>
        signedIn ? ok(devEmployee) : fail(401, 'UNAUTHENTICATED', 'Please sign in'),
      ...emptyDashboard,
      'GET /requisitions/form-options': () => fail(500, 'INTERNAL_ERROR', 'not needed'),
    });
    const { router } = renderApp('/requisitions/new');

    expect(await screen.findByRole('heading', { name: 'Welcome Back' })).toBeInTheDocument();
    expect(router.state.location.search).toBe('?returnTo=%2Frequisitions%2Fnew');

    signedIn = true;
    await userEvent.click(await screen.findByRole('button', { name: /Dev Employee/ }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/requisitions/new'));
    // From now on every API call carries the chosen test user.
    const me = api.calls.find((c) => c.path === '/auth/me');
    expect(me?.headers['X-Dev-User']).toBe('DEV-0004');
    expect(sessionStorage.getItem('hr.devUser')).toBe('DEV-0004');
  });

  it('development mode: the Microsoft button is shown but switched off, with the reason', async () => {
    fakeApi(baseHandlers(null));
    renderApp('/sign-in');
    const button = await screen.findByRole('button', { name: 'Sign in with Microsoft' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(/switched off in development mode/);
  });

  it('“Contact IT Support” e-mails the configured support address', async () => {
    vi.stubEnv('VITE_SUPPORT_EMAIL', 'it-support@example.com');
    fakeApi(baseHandlers(null));
    renderApp('/sign-in');
    const link = await screen.findByRole('link', { name: 'Contact IT Support' });
    expect(link.getAttribute('href')).toMatch(/^mailto:it-support@example\.com\?subject=/);
    vi.unstubAllEnvs();
  });

  it('shows only the five main logins, in role order', async () => {
    const user = (employeeCode: string, fullName: string, role?: Role): DevUserOption => ({
      employeeCode,
      fullName,
      designation: null,
      roles: role ? ['EMPLOYEE', role] : ['EMPLOYEE'],
    });
    fakeApi({
      ...baseHandlers(null),
      // Deliberately in a different order from the screen.
      'GET /auth/dev-users': () =>
        ok([
          user('DEV-0001', 'Dev Admin', 'ADMIN'),
          user('DEV-0002', 'Dev HR', 'HR'),
          user('DEV-0003', 'Dev Manager', 'MANAGER'),
          user('DEV-0004', 'Dev Employee'),
          user('DEV-0005', 'Dev Other Manager', 'MANAGER'),
          user('DEV-0007', 'Dev Super Admin', 'SUPER_ADMIN'),
        ]),
    });
    renderApp('/sign-in');
    await screen.findByRole('button', { name: /Dev Super Admin/ });
    const names = screen.getAllByRole('button', { name: /^Dev / }).map((b) => b.textContent);
    expect(
      names.slice(0, 5).map((n) => n?.match(/(Super Admin|Admin|HR|Manager|Employee)$/)?.[0]),
    ).toEqual(['Employee', 'Manager', 'HR', 'Admin', 'Super Admin']);
    // Everyone else signs in with Microsoft: not listed (owner, 2026-12-05).
    expect(screen.queryByText(/Dev Other Manager/)).toBeNull();
    expect(screen.queryByText(/More test users/)).toBeNull();
  });

  it('lists the test users with their roles', async () => {
    fakeApi(baseHandlers(null));
    renderApp('/sign-in');
    const hr = await screen.findByRole('button', { name: /Dev HR/ });
    expect(hr).toHaveTextContent('HR');
    expect(screen.getByText(/only exists in development/)).toBeInTheDocument();
  });

  it('never redirects to another website after sign-in', async () => {
    fakeApi({ ...baseHandlers(), ...emptyDashboard });
    const { router } = renderApp('/sign-in?returnTo=//evil.example.com', {
      signedInAs: 'DEV-0004',
    });
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });

  it('explains Microsoft sign-in is pending when the API is in Entra mode', async () => {
    fakeApi({ 'GET /auth/config': () => ok({ mode: 'entra' }) });
    renderApp('/sign-in');
    expect(await screen.findByText(/Microsoft sign-in is being set up/)).toBeInTheDocument();
    expect(screen.queryByText(/pick a test user/i)).not.toBeInTheDocument();
  });

  it('shows a clear message when the API is down', async () => {
    fakeApi({});
    vi_fetchFailsCompletely();
    renderApp('/sign-in');
    expect(await screen.findByText('Can’t reach the HR system')).toBeInTheDocument();
  });

  it('signing out clears the session and returns to sign-in', async () => {
    fakeApi({ ...baseHandlers(), ...emptyDashboard });
    const { router } = renderApp('/', { signedInAs: 'DEV-0004' });
    await userEvent.click(await screen.findByRole('button', { name: /Sign out/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/sign-in'));
    expect(sessionStorage.getItem('hr.devUser')).toBeNull();
  });

  it('if the server ends the session (401), the user is sent to sign-in with a message', async () => {
    let calls = 0;
    fakeApi({
      ...baseHandlers(),
      // First /me works (page loads), then the dashboard call is refused.
      'GET /auth/me': () =>
        ++calls === 1 ? ok(devEmployee) : fail(401, 'UNAUTHENTICATED', 'expired'),
      'GET /requisitions/mine/summary': () => fail(401, 'UNAUTHENTICATED', 'expired'),
      'GET /requisitions/mine': () => fail(401, 'UNAUTHENTICATED', 'expired'),
    });
    const { router } = renderApp('/', { signedInAs: 'DEV-0004' });
    expect(await screen.findByText(/Your sign-in has ended/)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/sign-in');
  });
});

function vi_fetchFailsCompletely() {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
  );
}

describe('the brand side', () => {
  it('shows the requisition workflow and the advantages', async () => {
    fakeApi(baseHandlers(null));
    renderApp('/sign-in');
    const steps = await screen.findByRole('heading', { name: 'How a requisition moves' });
    expect(
      within(steps.parentElement!)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      '1RaiseEmployee',
      '2ApproveManager',
      '3ApproveHR',
      '4RecruitScreen & interview',
      '5JoinPosition filled',
    ]);
    for (const title of [
      'Clear approvals',
      'Employee referrals',
      'One candidate record',
      'Secure by design',
    ]) {
      expect(screen.getByText(title)).toBeInTheDocument();
    }
  });
});
