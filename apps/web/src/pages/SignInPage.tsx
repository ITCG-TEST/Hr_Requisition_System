/**
 * Sign-in page (prototype screen 1).
 * Development: pick a test user. Microsoft (Level 9A): "Sign in with Microsoft",
 * shown once the Entra settings exist (docs/auth/ENTRA_SETUP.md).
 */
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { APP_NAME, COMPANY_NAME, MAIN_DEV_LOGINS, type DevUserOption } from '@hr/shared';
import { useAuth } from '../auth/AuthProvider';
import { Alert, Spinner } from '../components/ui/display';
import { api, ApiError } from '../lib/api';

/** Only allow returning to a page inside this app (never to another website). */
function safeReturnTo(value: string | null) {
  return value && value.startsWith('/') && !value.startsWith('//') ? value : '/';
}

/** Optional: the IT support address for "Contact IT Support" (VITE_SUPPORT_EMAIL). */
const supportEmail = () => import.meta.env['VITE_SUPPORT_EMAIL']?.trim() || null;

const ROLE_LABEL: Record<string, string> = {
  EMPLOYEE: 'Employee',
  MANAGER: 'Manager',
  HR: 'HR',
  ADMIN: 'Admin',
  SUPER_ADMIN: 'Super Admin',
};

export function SignInPage() {
  const { state, signInAsDevUser, signInWithMicrosoft } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  // After Microsoft, the wanted page comes back with the sign-in (the address bar loses it).
  const returnTo = safeReturnTo(
    params.get('returnTo') ?? (state.status === 'signedIn' ? (state.returnTo ?? null) : null),
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isDev = state.status === 'signedOut' && state.mode === 'dev';
  const SUPPORT_EMAIL = supportEmail();
  const microsoftAvailable =
    state.status === 'signedOut' && state.mode === 'entra' && state.microsoftReady === true;
  const devUsers = useQuery({
    queryKey: ['dev-users'],
    queryFn: () => api<DevUserOption[]>('/auth/dev-users'),
    enabled: isDev,
  });

  // The five main logins (one per role) first; everyone else under "More test users".
  const mainUsers = MAIN_DEV_LOGINS.flatMap(
    (code) => devUsers.data?.find((u) => u.employeeCode === code) ?? [],
  );
  const otherUsers = devUsers.data?.filter((u) => !mainUsers.includes(u)) ?? [];

  if (state.status === 'signedIn') return <Navigate to={returnTo} replace />;

  async function pick(code: string) {
    setBusy(code);
    setError(null);
    try {
      await signInAsDevUser(code);
      navigate(returnTo, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sign-in failed. Please try again.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex min-h-screen flex-wrap">
      <section className="flex flex-[1_1_480px] flex-col justify-between gap-12 bg-brand-dark px-8 py-12 text-white sm:px-14 sm:py-16">
        <div className="flex max-w-xl flex-col gap-3">
          <p className="text-sm font-semibold tracking-widest text-[#9fe3dd] uppercase">
            {COMPANY_NAME}
          </p>
          <h1 className="text-4xl leading-tight font-bold sm:text-[44px]">{APP_NAME}</h1>
          <p className="text-lg leading-relaxed text-[#d5efec]">
            Raise hiring requests, get them approved, and track every candidate from screening to
            joining, all in one place.
          </p>
        </div>
        <ol className="grid max-w-xl grid-cols-1 gap-4 sm:grid-cols-3">
          {[
            ['1. Request', 'An employee raises a requisition'],
            ['2. Approve', 'The manager approves, then HR'],
            ['3. Hire', 'HR runs candidates to joining'],
          ].map(([title, text]) => (
            <li key={title} className="flex flex-col gap-1.5 border-t-2 border-[#3fc1b5] pt-3">
              <span className="font-semibold">{title}</span>
              <span className="text-sm leading-relaxed text-[#d5efec]">{text}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="flex flex-[1_1_480px] items-center justify-center px-4 py-12">
        <div className="w-full max-w-md overflow-hidden rounded-2xl border border-border bg-surface shadow-[0_12px_32px_-12px_rgba(11,79,85,0.25)]">
          {/* Teal strip across the top of the card (ITCG brand colours). */}
          <div
            aria-hidden="true"
            className="h-1.5 bg-gradient-to-r from-[#1a9fa3] via-[#3fb8b3] to-[#a8dedb]"
          />
          <div className="flex flex-col gap-6 p-8 sm:p-10">
            <img src="/itcg-logo.png" alt="ITCG Delivering Technology" className="h-auto w-36" />
            <div className="flex flex-col gap-1.5">
              <h2 className="text-2xl font-bold">Welcome Back</h2>
              <p className="text-[15px] text-muted">Sign in to access your account.</p>
            </div>

            {state.status === 'loading' ? <Spinner label="Connecting…" /> : null}
            {state.status === 'unavailable' ? (
              <Alert tone="danger" title="Can’t reach the HR system">
                {state.message}
              </Alert>
            ) : null}
            {state.status === 'signedOut' && state.notice ? (
              <Alert tone="info">{state.notice}</Alert>
            ) : null}
            {error ? <Alert tone="danger">{error}</Alert> : null}

            {state.status === 'signedOut' ? (
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  disabled={!microsoftAvailable || busy !== null}
                  aria-describedby={microsoftAvailable ? undefined : 'microsoft-off'}
                  onClick={async () => {
                    setBusy('microsoft');
                    setError(null);
                    try {
                      await signInWithMicrosoft(returnTo);
                    } catch {
                      setError('Could not open Microsoft sign-in. Please try again.');
                      setBusy(null);
                    }
                  }}
                  className="group flex min-h-14 w-full items-center gap-3 rounded-xl border border-border bg-background px-5 text-left text-[17px] font-semibold text-foreground transition-colors hover:border-primary hover:bg-primary-soft disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:border-border disabled:hover:bg-background"
                >
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 18 18"
                    aria-hidden="true"
                    className="shrink-0"
                  >
                    <rect x="0" y="0" width="8" height="8" fill="#F25022" />
                    <rect x="10" y="0" width="8" height="8" fill="#7FBA00" />
                    <rect x="0" y="10" width="8" height="8" fill="#00A4EF" />
                    <rect x="10" y="10" width="8" height="8" fill="#FFB900" />
                  </svg>
                  <span className="flex-1">
                    {busy === 'microsoft' ? 'Opening Microsoft…' : 'Sign in with Microsoft'}
                  </span>
                  <ChevronRight
                    aria-hidden
                    className="size-5 shrink-0 text-muted transition-transform group-enabled:group-hover:translate-x-0.5"
                  />
                </button>
                {!microsoftAvailable ? (
                  <p id="microsoft-off" className="text-[13px] text-muted">
                    {state.mode === 'dev'
                      ? 'Microsoft sign-in is switched off in development mode. Pick a test user below.'
                      : 'Microsoft sign-in is being set up. It will be available once IT completes the Microsoft app registration.'}
                  </p>
                ) : null}
              </div>
            ) : null}

            <p className="text-center text-[15px] text-muted">
              Need help?{' '}
              {SUPPORT_EMAIL ? (
                <a
                  href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('HR Recruitment System – sign-in help')}`}
                  className="font-semibold text-primary underline-offset-4 hover:underline"
                >
                  Contact IT Support
                </a>
              ) : (
                <span className="font-semibold text-foreground">Contact IT Support</span>
              )}
            </p>

            {isDev ? (
              <div className="flex flex-col gap-2.5 border-t border-border pt-5">
                <p className="text-[13px] font-semibold tracking-wide text-muted uppercase">
                  Development mode · pick a test user
                </p>
                {devUsers.isPending ? <Spinner label="Loading test users…" /> : null}
                {devUsers.isError ? (
                  <Alert tone="danger">Could not load the test users.</Alert>
                ) : null}
                <DevUserList users={mainUsers} busy={busy} onPick={pick} />
                {otherUsers.length > 0 ? (
                  <details className="group">
                    <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-primary">
                      More test users ({otherUsers.length})
                      <ChevronDown
                        aria-hidden
                        className="ml-1 size-4 transition-transform group-open:rotate-180"
                      />
                    </summary>
                    <DevUserList users={otherUsers} busy={busy} onPick={pick} />
                  </details>
                ) : null}
                <p className="text-[13px] leading-relaxed text-muted">
                  This list only exists in development. In production you sign in with Microsoft.
                </p>
              </div>
            ) : null}
          </div>
        </div>
      </section>
    </div>
  );
}

function DevUserList({
  users,
  busy,
  onPick,
}: {
  users: DevUserOption[];
  busy: string | null;
  onPick: (employeeCode: string) => void;
}) {
  return (
    <ul className="flex flex-col gap-2.5">
      {users.map((u) => (
        <li key={u.employeeCode}>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => onPick(u.employeeCode)}
            className="flex min-h-12 w-full items-center justify-between gap-3 rounded-lg border border-border px-4 py-2 text-left hover:border-primary hover:bg-primary-soft disabled:opacity-60"
          >
            <span className="flex flex-col">
              <span className="font-medium">{u.fullName}</span>
              <span className="text-[13px] text-muted">{u.designation ?? u.employeeCode}</span>
            </span>
            <span className="text-[13px] text-muted">
              {busy === u.employeeCode
                ? 'Signing in…'
                : u.roles
                    .filter((r) => r !== 'EMPLOYEE')
                    .map((r) => ROLE_LABEL[r])
                    .join(', ') || 'Employee'}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
