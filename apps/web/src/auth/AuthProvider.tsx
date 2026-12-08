/**
 * Sign-in state for the whole app: who is signed in, what they may do, and
 * how to sign in/out. Pages use the `useAuth()` hook.
 *
 * Development mode: the chosen test user's employee code is kept in this
 * browser TAB only (sessionStorage) and sent as the X-Dev-User header.
 * Microsoft mode (Level 9A): sign-in happens on Microsoft's page; every API
 * call then carries a short-lived Microsoft access token (see microsoft.ts).
 * If the Microsoft settings are missing, the sign-in page says it's being set up.
 */
import { useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { AuthConfig, AuthMode, CurrentUser, Permission } from '@hr/shared';
import { api, ApiError, setApiSession } from '../lib/api';
import {
  createMicrosoftAuth,
  microsoftErrorText,
  readMicrosoftConfig,
  type MicrosoftAuth,
} from './microsoft';

const DEV_USER_KEY = 'hr.devUser';
const ENDED = 'Your sign-in has ended. Please sign in again.';

function readStoredDevUser() {
  try {
    return sessionStorage.getItem(DEV_USER_KEY);
  } catch {
    return null;
  }
}
function storeDevUser(code: string | null) {
  try {
    if (code) sessionStorage.setItem(DEV_USER_KEY, code);
    else sessionStorage.removeItem(DEV_USER_KEY);
  } catch {
    /* storage unavailable (private mode): sign-in lasts until reload */
  }
}

type AuthState =
  | { status: 'loading' }
  | { status: 'unavailable'; message: string }
  | {
      status: 'signedOut';
      mode: AuthMode;
      notice?: string;
      /** Microsoft mode: false while the Microsoft settings are missing. */
      microsoftReady?: boolean;
    }
  | {
      status: 'signedIn';
      mode: AuthMode;
      user: CurrentUser;
      /** Microsoft mode: the page the user wanted before going to Microsoft. */
      returnTo?: string | null;
    };

interface AuthContextValue {
  state: AuthState;
  signInAsDevUser: (employeeCode: string) => Promise<void>;
  signInWithMicrosoft: (returnTo: string) => Promise<void>;
  signOut: (notice?: string) => void;
  can: (permission: Permission) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  const microsoft = useRef<MicrosoftAuth | null>(null);

  /** Forget the session in this app (no trip to Microsoft). */
  const endSession = useCallback(
    (notice?: string) => {
      storeDevUser(null);
      setApiSession({ onUnauthenticated: () => {} });
      queryClient.clear();
      setState((s) => ({
        status: 'signedOut',
        mode: 'mode' in s ? s.mode : 'dev',
        ...(s.status === 'signedIn' && s.mode === 'entra' ? { microsoftReady: true } : {}),
        ...('microsoftReady' in s ? { microsoftReady: s.microsoftReady } : {}),
        ...(notice ? { notice } : {}),
      }));
    },
    [queryClient],
  );

  const startDevSession = useCallback(
    async (devUser: string) => {
      setApiSession({ devUser, onUnauthenticated: () => endSession(ENDED) });
      const user = await api<CurrentUser>('/auth/me');
      storeDevUser(devUser);
      setState({ status: 'signedIn', mode: 'dev', user });
    },
    [endSession],
  );

  const startMicrosoftSession = useCallback(
    async (ms: MicrosoftAuth, returnTo: string | null) => {
      setApiSession({
        getAccessToken: () => ms.getAccessToken(),
        onUnauthenticated: () => endSession(ENDED),
      });
      try {
        const user = await api<CurrentUser>('/auth/me');
        setState({ status: 'signedIn', mode: 'entra', user, returnTo });
      } catch (err) {
        // e.g. 403 "Your account is not set up in the HR system".
        setApiSession({ onUnauthenticated: () => {} });
        setState({
          status: 'signedOut',
          mode: 'entra',
          microsoftReady: true,
          notice: err instanceof ApiError ? err.message : 'Sign-in failed. Please try again.',
        });
      }
    },
    [endSession],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { mode } = await api<AuthConfig>('/auth/config');

        if (mode === 'entra') {
          const config = readMicrosoftConfig();
          if (!config) {
            if (!cancelled) setState({ status: 'signedOut', mode, microsoftReady: false });
            return;
          }
          const ms = (microsoft.current ??= createMicrosoftAuth(config));
          let started: Awaited<ReturnType<MicrosoftAuth['start']>>;
          try {
            started = await ms.start();
          } catch (err) {
            // Microsoft sent the person back with an error (set-up in Entra, consent, …):
            // show Microsoft's own code, not "HR system not reachable".
            console.error('Microsoft sign-in failed', err);
            if (!cancelled) {
              setState({
                status: 'signedOut',
                mode,
                microsoftReady: true,
                notice: microsoftErrorText(err),
              });
            }
            return;
          }
          const { account, returnTo } = started;
          if (cancelled) return;
          if (account) await startMicrosoftSession(ms, returnTo);
          else setState({ status: 'signedOut', mode, microsoftReady: true });
          return;
        }

        const stored = readStoredDevUser();
        if (stored) {
          try {
            await startDevSession(stored);
            return;
          } catch {
            storeDevUser(null);
          }
        }
        if (!cancelled) setState({ status: 'signedOut', mode });
      } catch (err) {
        if (!cancelled) {
          setState({
            status: 'unavailable',
            message:
              err instanceof ApiError
                ? err.message
                : 'The HR system is not reachable right now. Please try again shortly.',
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [startDevSession, startMicrosoftSession]);

  const value = useMemo<AuthContextValue>(
    () => ({
      state,
      signInAsDevUser: (code) => startDevSession(code),
      signInWithMicrosoft: async (returnTo) => {
        if (!microsoft.current) throw new Error('Microsoft sign-in is not set up');
        await microsoft.current.signIn(returnTo);
      },
      signOut: (notice) => {
        const wasMicrosoft = state.status === 'signedIn' && state.mode === 'entra';
        endSession(notice);
        // Also sign out at Microsoft, so the next person on this computer must sign in again.
        if (wasMicrosoft) void microsoft.current?.signOut();
      },
      can: (permission) =>
        state.status === 'signedIn' && state.user.permissions.includes(permission),
    }),
    [state, startDevSession, endSession],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** The signed-in user. Only use inside pages protected by <RequireAuth>. */
export function useCurrentUser(): CurrentUser {
  const { state } = useAuth();
  if (state.status !== 'signedIn') throw new Error('useCurrentUser used while signed out');
  return state.user;
}
