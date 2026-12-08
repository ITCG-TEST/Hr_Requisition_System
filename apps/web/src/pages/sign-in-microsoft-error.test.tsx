/** Coming back from Microsoft with an error shows Microsoft's reason, not "not reachable". */
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { microsoftErrorText } from '../auth/microsoft';
import { fakeApi, ok, renderApp } from '../test/render-app';

const AADSTS =
  'AADSTS9002326: Cross-origin token redemption is permitted only for the Single-Page Application client-type.\r\nTrace ID: 1234 Correlation ID: 5678';

vi.mock('../auth/microsoft', async (original) => ({
  ...(await original<typeof import('../auth/microsoft')>()),
  readMicrosoftConfig: () => ({ tenantId: 't', clientId: 'c', scope: 's' }),
  createMicrosoftAuth: () => ({
    start: () =>
      Promise.reject(
        Object.assign(new Error(AADSTS), { errorCode: 'invalid_request', errorMessage: AADSTS }),
      ),
    signIn: async () => {},
    getAccessToken: async () => 'token',
    signOut: async () => {},
  }),
}));

describe('Microsoft sign-in errors', () => {
  it('shows the AADSTS code and keeps the sign-in button usable', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fakeApi({ 'GET /auth/config': () => ok({ mode: 'entra' }) });
    renderApp('/sign-in');
    expect(
      await screen.findByText(/AADSTS9002326: Cross-origin token redemption/),
    ).toBeInTheDocument();
    expect(screen.queryByText('Can’t reach the HR system')).not.toBeInTheDocument();
    expect(screen.queryByText(/Trace ID/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in with Microsoft' })).toBeEnabled();
  });

  it('a reason without details still reads as a sentence', () => {
    expect(microsoftErrorText(undefined)).toBe(
      'Microsoft sign-in did not complete. Please try again, or send this message to IT support.',
    );
    expect(microsoftErrorText({ errorCode: 'user_cancelled' })).toMatch(/: user_cancelled /);
  });
});
