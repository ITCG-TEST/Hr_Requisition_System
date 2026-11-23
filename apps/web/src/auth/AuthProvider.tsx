/**
 * Sign-in state for the whole app: who is signed in, what they may do, and
 * how to sign in/out. Pages use the `useAuth()` hook.
 *
 * Development mode: the chosen test user's employee code is kept in this
 * browser TAB only (sessionStorage) and sent as the X-Dev-User header.
 * Microsoft mode: added once the Entra app registrations exist
 * (docs/auth/ENTRA_SETUP.md); until then the sign-in page explains this.
 */
import { useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { AuthConfig, AuthMode, CurrentUser, Permission } from '@hr/shared';
import { api, ApiError, setApiSession } from '../lib/api';

const DEV_USER_KEY = 'hr.devUser';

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
  | { status: 'signedOut'; mode: AuthMode; notice?: string }
  | { status: 'signedIn'; mode: AuthMode; user: CurrentUser };

interface AuthContextValue {
  state: AuthState;
  signInAsDevUser: (employeeCode: string) => Promise<void>;
  signOut: (notice?: string) => void;
  can: (permission: Permission) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<AuthState>({ status: 'loading' });

  const signOut = useCallback(
    (notice?: string) => {
      storeDevUser(null);
      setApiSession({ devUser: null, onUnauthenticated: () => {} });
      queryClient.clear();
      setState((s) => ({
        status: 'signedOut',
        mode: 'mode' in s ? s.mode : 'dev',
        ...(notice ? { notice } : {}),
      }));
    },
    [queryClient],
  );

  const startSession = useCallback(
    async (mode: AuthMode, devUser: string) => {
      setApiSession({
        devUser,
        onUnauthenticated: () => signOut('Your sign-in has ended. Please sign in again.'),
      });
      const user = await api<CurrentUser>('/auth/me');
      storeDevUser(devUser);
      setState({ status: 'signedIn', mode, user });
    },
    [signOut],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { mode } = await api<AuthConfig>('/auth/config');
        const stored = readStoredDevUser();
        if (mode === 'dev' && stored) {
          try {
            await startSession(mode, stored);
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
  }, [startSession]);

  const value = useMemo<AuthContextValue>(
    () => ({
      state,
      signInAsDevUser: (code) => startSession('dev', code),
      signOut,
      can: (permission) =>
        state.status === 'signedIn' && state.user.permissions.includes(permission),
    }),
    [state, startSession, signOut],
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
