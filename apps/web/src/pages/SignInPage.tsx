/**
 * Sign-in page (prototype screen 1; redesigned 2026-12-05: workflow and advantages on the
 * left, only the five role logins in development, fits one screen on a computer).
 * Development: pick a test user. Microsoft (Level 9A): "Sign in with Microsoft",
 * shown once the Entra settings exist (docs/auth/ENTRA_SETUP.md).
 */
import { useQuery } from '@tanstack/react-query';
import {
  ChevronRight,
  ClipboardCheck,
  FileSearch,
  Lock,
  ShieldCheck,
  UserPlus,
  type LucideIcon,
} from 'lucide-react';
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

  // Only the five main logins (one per role): the real employees sign in with Microsoft.
  const mainUsers = MAIN_DEV_LOGINS.flatMap(
    (code) => devUsers.data?.find((u) => u.employeeCode === code) ?? [],
  );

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
    <div className="flex min-h-screen flex-col lg:h-screen lg:flex-row lg:overflow-hidden">
      <BrandPanel />

      <section className="flex flex-1 items-center justify-center bg-[#f1fcf7] px-4 py-8 lg:py-4">
        <div className="w-full max-w-md overflow-hidden rounded-2xl border border-border bg-surface shadow-[0_16px_40px_-16px_rgba(13,82,50,0.35)]">
          {/* Teal strip across the top of the card (ITCG brand colours). */}
          <div
            aria-hidden="true"
            className="h-1.5 bg-gradient-to-r from-[#087a50] via-[#3fae84] to-[#ccfcf0]"
          />
          <div className="flex flex-col gap-5 p-7 sm:p-9">
            <img src="/itcg-logo.png" alt="ITCG Delivering Technology" className="h-auto w-32" />
            <div className="flex flex-col gap-1">
              <h2 className="text-2xl font-bold">Welcome Back</h2>
              <p className="text-[15px] text-muted">Sign in with your ITCG Microsoft account.</p>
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
                  className="group flex min-h-13 w-full items-center gap-3 rounded-xl bg-primary px-5 text-left text-[16px] font-semibold text-white transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:bg-primary"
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
                    className="size-5 shrink-0 transition-transform group-enabled:group-hover:translate-x-0.5"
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

            {isDev ? (
              <div className="flex flex-col gap-2.5 border-t border-border pt-4">
                <p className="text-[12px] font-semibold tracking-wide text-muted uppercase">
                  Development mode · pick a test user
                </p>
                {devUsers.isPending ? <Spinner label="Loading test users…" /> : null}
                {devUsers.isError ? (
                  <Alert tone="danger">Could not load the test users.</Alert>
                ) : null}
                <DevUserList users={mainUsers} busy={busy} onPick={pick} />
                <p className="text-[12px] leading-relaxed text-muted">
                  This list only exists in development. In production you sign in with Microsoft.
                </p>
              </div>
            ) : null}

            <p className="flex items-center justify-center gap-1.5 text-center text-[14px] text-muted">
              <ShieldCheck aria-hidden className="size-4 text-primary" />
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
          </div>
        </div>
      </section>
    </div>
  );
}

/** The workflow, in five steps. */
const STEPS: [title: string, who: string][] = [
  ['Raise', 'Employee'],
  ['Approve', 'Manager'],
  ['Approve', 'HR'],
  ['Recruit', 'Screen & interview'],
  ['Join', 'Position filled'],
];

const ADVANTAGES: [icon: LucideIcon, title: string, text: string][] = [
  [ClipboardCheck, 'Clear approvals', 'Manager, then HR. Every decision is recorded.'],
  [UserPlus, 'Employee referrals', 'Recommend people and follow their progress.'],
  [FileSearch, 'One candidate record', 'From old Excel data to screening and joining.'],
  [Lock, 'Secure by design', 'Microsoft sign-in. Documents kept in SharePoint.'],
];

/** The left side: what the system is for, how a requisition moves, and why it helps. */
function BrandPanel() {
  return (
    <section
      aria-label={`${COMPANY_NAME}, ${APP_NAME}`}
      className="relative flex flex-col justify-center gap-6 overflow-hidden bg-gradient-to-br from-[#087a50] via-[#087a50] to-[#075c3d] px-6 py-10 text-white sm:px-12 lg:w-[54%] lg:px-14 lg:py-8"
    >
      {/* Soft brand circles in the background. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -right-24 size-72 rounded-full bg-mint-muted/10"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-32 -left-20 size-80 rounded-full bg-mint-muted/5"
      />

      <span className="relative self-start rounded-2xl bg-white px-4 py-2.5 shadow-sm">
        <img src="/itcg-logo.png" alt="ITCG Delivering Technology" className="h-10 w-auto" />
      </span>
      <div className="relative flex max-w-2xl flex-col gap-3">
        <p className="flex items-center gap-3 text-[13px] font-semibold tracking-[0.18em] text-white uppercase">
          <span aria-hidden="true" className="h-0.5 w-8 bg-mint-muted" />
          {COMPANY_NAME} · Delivering Technology
        </p>
        <h1 className="text-[32px] leading-tight font-bold sm:text-[40px]">
          Hire the right people,
          <span className="block text-mint-muted">with every step on record.</span>
        </h1>
      </div>

      <div className="relative max-w-2xl rounded-2xl bg-white p-5 text-foreground shadow-[0_18px_40px_-18px_rgba(0,0,0,0.5)]">
        <h2 className="text-[15px] font-semibold">How a requisition moves</h2>
        <ol className="mt-4 grid grid-cols-5 gap-1">
          {STEPS.map(([title, who], i) => (
            <li key={`${title}-${who}`} className="relative flex flex-col items-center text-center">
              {i > 0 ? (
                <span
                  aria-hidden="true"
                  className="absolute top-4 right-1/2 h-0.5 w-full -translate-x-4 bg-mint-muted"
                />
              ) : null}
              <span className="relative z-10 flex size-8 items-center justify-center rounded-full bg-primary text-sm font-bold text-white ring-4 ring-white">
                {i + 1}
              </span>
              <span className="mt-2 text-[13px] font-semibold">{title}</span>
              <span className="text-[12px] leading-snug text-muted">{who}</span>
            </li>
          ))}
        </ol>
      </div>

      <ul className="relative grid max-w-2xl grid-cols-1 gap-3 sm:grid-cols-2">
        {ADVANTAGES.map(([Icon, title, text]) => (
          <li
            key={title}
            className="flex items-start gap-3 rounded-xl border border-white/20 bg-[#075c3d]/60 p-4 backdrop-blur-sm"
          >
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft/15 text-mint-muted">
              <Icon aria-hidden className="size-5" />
            </span>
            <span className="flex flex-col gap-0.5">
              <span className="text-[15px] font-semibold">{title}</span>
              <span className="text-[13px] leading-snug text-white">{text}</span>
            </span>
          </li>
        ))}
      </ul>

      <p className="relative flex max-w-2xl flex-wrap gap-x-5 gap-y-1 border-t border-white/15 pt-4 text-[13px] text-white">
        <span>✓ Every step audited</span>
        <span>✓ Private by default</span>
        <span>✓ Built for ITCG teams</span>
      </p>
    </section>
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
    <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {users.map((u) => (
        // The last one alone in its row takes the whole row.
        <li key={u.employeeCode} className="sm:[&:last-child:nth-child(odd)]:col-span-2">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => onPick(u.employeeCode)}
            className="flex min-h-11 w-full flex-col items-start justify-center rounded-lg border border-border px-3 py-1.5 text-left hover:border-primary hover:bg-primary-soft disabled:opacity-60"
          >
            <span className="text-[14px] font-medium">{u.fullName}</span>
            <span className="text-[12px] text-muted">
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
