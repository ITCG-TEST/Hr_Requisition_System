/**
 * Level 9A — "Sign in with Microsoft".
 * Microsoft's library (MSAL) is replaced by a stand-in, so these tests check
 * OUR behaviour without the internet: where we send the user, what token we
 * attach to API calls, and what we show when the HR system refuses the account.
 */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseHandlers, devEmployee, fail, fakeApi, ok, renderApp } from '../test/render-app';

const msal = vi.hoisted(() => ({
  comingBackWith: null as { account: { username: string }; state: string | null } | null,
  loginRedirect: vi.fn(async () => {}),
  logoutRedirect: vi.fn(async () => {}),
  acquireTokenSilent: vi.fn(async () => ({ accessToken: 'token-from-microsoft' })),
  acquireTokenRedirect: vi.fn(async () => {}),
}));

vi.mock('@azure/msal-browser', () => {
  class InteractionRequiredAuthError extends Error {}
  class PublicClientApplication {
    private active: unknown = null;
    async initialize() {}
    async handleRedirectPromise() {
      return msal.comingBackWith;
    }
    getActiveAccount() {
      return this.active;
    }
    setActiveAccount(account: unknown) {
      this.active = account;
    }
    getAllAccounts() {
      return [];
    }
    loginRedirect = msal.loginRedirect;
    logoutRedirect = msal.logoutRedirect;
    acquireTokenSilent = msal.acquireTokenSilent;
    acquireTokenRedirect = msal.acquireTokenRedirect;
  }
  return { PublicClientApplication, InteractionRequiredAuthError };
});

const SCOPE = 'api://aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee/access_as_user';
const entraConfig = () => ok({ mode: 'entra' });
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

beforeEach(() => {
  vi.stubEnv('VITE_ENTRA_TENANT_ID', '11111111-2222-4333-8444-555555555555');
  vi.stubEnv('VITE_ENTRA_SPA_CLIENT_ID', '99999999-8888-4777-8666-555555555555');
  vi.stubEnv('VITE_ENTRA_API_SCOPE', SCOPE);
  msal.comingBackWith = null;
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllEnvs());

describe('Sign in with Microsoft', () => {
  it('sends the user to Microsoft, remembering the page they wanted', async () => {
    fakeApi({ 'GET /auth/config': entraConfig });
    renderApp('/requisitions/new');

    await userEvent.click(await screen.findByRole('button', { name: 'Sign in with Microsoft' }));
    expect(msal.loginRedirect).toHaveBeenCalledWith({
      scopes: [SCOPE],
      state: '/requisitions/new',
      prompt: 'select_account',
    });
    // No test-user picker in Microsoft mode.
    expect(screen.queryByText(/pick a test user/i)).not.toBeInTheDocument();
  });

  it('back from Microsoft: API calls carry the Microsoft token, and the user lands on that page', async () => {
    msal.comingBackWith = { account: { username: 'poc1@example.com' }, state: '/requisitions/new' };
    const api = fakeApi({
      'GET /auth/config': entraConfig,
      'GET /auth/me': () => ok(devEmployee),
      'GET /requisitions/form-options': () => fail(500, 'INTERNAL_ERROR', 'not needed'),
    });
    const { router } = renderApp('/sign-in');

    await waitFor(() => expect(router.state.location.pathname).toBe('/requisitions/new'));
    const me = api.calls.find((c) => c.path === '/auth/me');
    expect(me?.headers['Authorization']).toBe('Bearer token-from-microsoft');
    expect(me?.headers['X-Dev-User']).toBeUndefined();
  });

  it('a Microsoft account that is not in the HR system sees the reason', async () => {
    msal.comingBackWith = { account: { username: 'stranger@example.com' }, state: '/' };
    fakeApi({
      'GET /auth/config': entraConfig,
      'GET /auth/me': () =>
        fail(403, 'FORBIDDEN', 'Your account is not set up in the HR system. Please contact HR.'),
    });
    renderApp('/sign-in');
    expect(await screen.findByText(/not set up in the HR system/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in with Microsoft' })).toBeInTheDocument();
  });

  it('signing out also signs out at Microsoft', async () => {
    msal.comingBackWith = { account: { username: 'poc1@example.com' }, state: '/' };
    fakeApi({ ...baseHandlers(), 'GET /auth/config': entraConfig, ...emptyDashboard });
    renderApp('/sign-in');
    await userEvent.click(await screen.findByRole('button', { name: /^Sign out$/ }));
    expect(msal.logoutRedirect).toHaveBeenCalled();
  });

  it('when the Microsoft settings are missing, explains that sign-in is being set up', async () => {
    vi.stubEnv('VITE_ENTRA_SPA_CLIENT_ID', '');
    fakeApi({ 'GET /auth/config': entraConfig });
    renderApp('/sign-in');
    expect(await screen.findByText(/Microsoft sign-in is being set up/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in with Microsoft' })).toBeDisabled();
  });
});
