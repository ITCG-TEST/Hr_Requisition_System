/**
 * Microsoft (Entra ID) sign-in in the browser, using Microsoft's official
 * library (MSAL). How it works:
 *
 * 1. "Sign in with Microsoft" sends the user to Microsoft's own sign-in page.
 *    The password is typed THERE, never into this app.
 * 2. Microsoft sends the user back to /sign-in with proof of sign-in.
 * 3. For every API call, MSAL gives us a short-lived ACCESS TOKEN for the HR
 *    API (renewed silently). The API checks it (Level 5) and finds the person
 *    in the HR system.
 *
 * Settings (all three required; from the app registrations in
 * docs/auth/ENTRA_SETUP.md): VITE_ENTRA_TENANT_ID, VITE_ENTRA_SPA_CLIENT_ID,
 * VITE_ENTRA_API_SCOPE.
 */
import {
  InteractionRequiredAuthError,
  PublicClientApplication,
  type AccountInfo,
} from '@azure/msal-browser';

export interface MicrosoftConfig {
  tenantId: string;
  clientId: string;
  scope: string;
}

/** The settings, or null if any is missing (then Microsoft sign-in is "being set up"). */
export function readMicrosoftConfig(): MicrosoftConfig | null {
  const tenantId = import.meta.env['VITE_ENTRA_TENANT_ID']?.trim();
  const clientId = import.meta.env['VITE_ENTRA_SPA_CLIENT_ID']?.trim();
  const scope = import.meta.env['VITE_ENTRA_API_SCOPE']?.trim();
  return tenantId && clientId && scope ? { tenantId, clientId, scope } : null;
}

/** Microsoft sends the user back here after sign-in; register it on the web app. */
export const redirectPath = '/sign-in';

/**
 * The address registered in Entra as the SPA redirect URI: this site + /sign-in
 * (e.g. https://hr.itcgindia.com/sign-in), or VITE_ENTRA_REDIRECT_URI when IT set one.
 */
export function redirectUri() {
  return (
    import.meta.env['VITE_ENTRA_REDIRECT_URI']?.trim() || `${window.location.origin}${redirectPath}`
  );
}

export interface MicrosoftAuth {
  /** Finish a sign-in coming back from Microsoft, or find an existing one. */
  start(): Promise<{ account: AccountInfo | null; returnTo: string | null }>;
  signIn(returnTo: string): Promise<void>;
  getAccessToken(): Promise<string>;
  signOut(): Promise<void>;
}

export function createMicrosoftAuth(config: MicrosoftConfig): MicrosoftAuth {
  const app = new PublicClientApplication({
    auth: {
      clientId: config.clientId,
      authority: `https://login.microsoftonline.com/${config.tenantId}`,
      redirectUri: redirectUri(),
      postLogoutRedirectUri: redirectUri(),
    },
    // Per browser tab, cleared when the tab closes (like the dev sign-in).
    cache: { cacheLocation: 'sessionStorage' },
  });
  const scopes = [config.scope];
  let initialised: Promise<void> | null = null;
  const ready = () => (initialised ??= app.initialize());

  return {
    async start() {
      await ready();
      const result = await app.handleRedirectPromise();
      const account = result?.account ?? app.getActiveAccount() ?? app.getAllAccounts()[0] ?? null;
      if (account) app.setActiveAccount(account);
      return { account, returnTo: result?.state ?? null };
    },
    async signIn(returnTo) {
      await ready();
      await app.loginRedirect({ scopes, state: returnTo, prompt: 'select_account' });
    },
    async getAccessToken() {
      await ready();
      const account = app.getActiveAccount();
      if (!account) throw new Error('Not signed in with Microsoft');
      try {
        return (await app.acquireTokenSilent({ scopes, account })).accessToken;
      } catch (err) {
        // The sign-in expired or needs consent: go back to Microsoft.
        if (err instanceof InteractionRequiredAuthError) {
          await app.acquireTokenRedirect({ scopes, account });
        }
        throw err;
      }
    },
    async signOut() {
      await ready();
      await app.logoutRedirect({ account: app.getActiveAccount() ?? null });
    },
  };
}

/**
 * Microsoft's reason when sign-in did not complete, for the sign-in page: its AADSTS code
 * and first sentence (no trace IDs), so IT can look it up. Never "HR system not reachable".
 */
export function microsoftErrorText(err: unknown): string {
  const e = (err ?? {}) as { errorCode?: unknown; errorMessage?: unknown; message?: unknown };
  const raw = [e.errorMessage, e.message].find((m): m is string => typeof m === 'string') ?? '';
  const first = raw
    .split(/\r?\n|Trace ID:/)[0]!
    .trim()
    .slice(0, 300);
  const code = typeof e.errorCode === 'string' && e.errorCode ? e.errorCode : '';
  const detail = first || code;
  return `Microsoft sign-in did not complete${detail ? `: ${detail}` : '.'} Please try again, or send this message to IT support.`;
}
