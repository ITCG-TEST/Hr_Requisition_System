/**
 * Sign-in page (prototype screen 1).
 * Development: pick a test user. Microsoft: shown once the Entra app
 * registrations exist (docs/auth/ENTRA_SETUP.md).
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { APP_NAME, COMPANY_NAME, type DevUserOption } from '@hr/shared';
import { useAuth } from '../auth/AuthProvider';
import { Alert, Spinner } from '../components/ui/display';
import { api, ApiError } from '../lib/api';

/** Only allow returning to a page inside this app (never to another website). */
function safeReturnTo(value: string | null) {
  return value && value.startsWith('/') && !value.startsWith('//') ? value : '/';
}

const ROLE_LABEL: Record<string, string> = {
  EMPLOYEE: 'Employee',
  MANAGER: 'Manager',
  HR: 'HR',
  ADMIN: 'Admin',
};

export function SignInPage() {
  const { state, signInAsDevUser } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const returnTo = safeReturnTo(params.get('returnTo'));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isDev = state.status === 'signedOut' && state.mode === 'dev';
  const devUsers = useQuery({
    queryKey: ['dev-users'],
    queryFn: () => api<DevUserOption[]>('/auth/dev-users'),
    enabled: isDev,
  });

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
        <div className="flex w-full max-w-md flex-col gap-6 rounded-2xl border border-border bg-surface p-8 sm:p-10">
          <img src="/itcg-logo.png" alt="ITCG Delivering Technology" className="h-auto w-44" />
          <div className="flex flex-col gap-1.5">
            <h2 className="text-2xl font-bold">Sign in</h2>
            <p className="text-[15px] text-muted">Use your ITCG work account.</p>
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

          {state.status === 'signedOut' && state.mode === 'entra' ? (
            <Alert tone="info" title="Microsoft sign-in is being set up">
              It will be available once IT completes the Microsoft app registration.
            </Alert>
          ) : null}

          {isDev ? (
            <div className="flex flex-col gap-2.5 border-t border-border pt-5">
              <p className="text-[13px] font-semibold tracking-wide text-muted uppercase">
                Development mode · pick a test user
              </p>
              {devUsers.isPending ? <Spinner label="Loading test users…" /> : null}
              {devUsers.isError ? (
                <Alert tone="danger">Could not load the test users.</Alert>
              ) : null}
              <ul className="flex flex-col gap-2.5">
                {devUsers.data?.map((u) => (
                  <li key={u.employeeCode}>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => pick(u.employeeCode)}
                      className="flex min-h-12 w-full items-center justify-between gap-3 rounded-lg border border-border px-4 py-2 text-left hover:border-primary hover:bg-primary-soft disabled:opacity-60"
                    >
                      <span className="flex flex-col">
                        <span className="font-medium">{u.fullName}</span>
                        <span className="text-[13px] text-muted">
                          {u.designation ?? u.employeeCode}
                        </span>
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
              <p className="text-[13px] leading-relaxed text-muted">
                This list only exists in development. In production you sign in with Microsoft.
              </p>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}
