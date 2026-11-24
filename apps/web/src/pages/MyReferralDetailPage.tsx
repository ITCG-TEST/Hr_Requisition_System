/** One of my referrals: what I submitted, its status timeline, and withdrawing. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import type { MyReferralDetail } from '@hr/shared';
import { Button } from '../components/ui/button';
import { Alert, Badge, Card, Spinner } from '../components/ui/display';
import { api, ApiError } from '../lib/api';
import {
  formatDateTime,
  REFERRAL_CATEGORY_LABEL,
  REFERRAL_STATUS_LABEL,
  REFERRAL_STATUS_TONE,
} from '../lib/format';
import { NotFoundPage } from './StatusPages';

export function MyReferralDetailPage() {
  const { id } = useParams();
  const flash = useLocation().state as { justSubmitted?: boolean } | null;
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);

  const query = useQuery({
    queryKey: ['my-referral', id],
    queryFn: () => api<MyReferralDetail>(`/referrals/mine/${id}`),
  });
  const withdraw = useMutation({
    mutationFn: (version: number) =>
      api<MyReferralDetail>(`/referrals/mine/${id}/withdraw`, {
        method: 'POST',
        body: { version },
      }),
    onSuccess: async (updated) => {
      setConfirming(false);
      queryClient.setQueryData(['my-referral', id], updated);
      await queryClient.invalidateQueries({ queryKey: ['my-referrals'] });
    },
    onError: async (err) => {
      setConfirming(false);
      if (err instanceof ApiError && err.status === 409) {
        await queryClient.invalidateQueries({ queryKey: ['my-referral', id] });
      }
    },
  });

  if (query.isPending) return <Spinner />;
  if (query.isError) {
    if (query.error instanceof ApiError && query.error.status === 404) return <NotFoundPage />;
    return <Alert tone="danger">Could not load this referral. {query.error.message}</Alert>;
  }
  const r = query.data;
  const facts: [string, string][] = [
    ['Type', REFERRAL_CATEGORY_LABEL[r.category]],
    ['Position', r.position ?? 'No particular vacancy'],
    ['Contact number', r.phone],
    ['Email', r.email],
    ['Domain', r.domain],
    ['Current designation', r.currentDesignation ?? 'Fresher'],
    ['Experience', `${r.experienceYears} ${r.experienceYears === 1 ? 'year' : 'years'}`],
    ['Preferred locations', r.preferredLocations.join(', ')],
    ['Skills', r.skills.join(', ')],
    ['Resume', r.resumeFileName ?? '–'],
  ];

  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <Link to="/referrals" className="text-sm text-primary underline-offset-4 hover:underline">
        Back to my referrals
      </Link>
      {flash?.justSubmitted ? (
        <Alert tone="info" title={`${r.referralNo} has been sent to HR`}>
          You can follow its status here. Thank you for the referral.
        </Alert>
      ) : null}

      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-sm text-muted">
            {r.referralNo} · submitted {formatDateTime(r.submittedAt)}
          </p>
          <h1 className="text-[28px] font-bold break-words">{r.candidateName}</h1>
        </div>
        <Badge tone={REFERRAL_STATUS_TONE[r.status]}>{REFERRAL_STATUS_LABEL[r.status]}</Badge>
      </header>

      {withdraw.error ? <Alert tone="danger">{withdraw.error.message}</Alert> : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card className="flex flex-col gap-6 p-6">
          <h2 className="text-lg font-semibold">What you submitted</h2>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
            {facts.map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-[13px] text-muted">{label}</dt>
                <dd className="mt-0.5 font-medium break-words">{value}</dd>
              </div>
            ))}
          </dl>
          {r.remarks ? (
            <div className="flex flex-col gap-1.5">
              <h3 className="text-[13px] text-muted">Your remarks</h3>
              <p className="break-words whitespace-pre-line">{r.remarks}</p>
            </div>
          ) : null}
          <div className="flex flex-col gap-1.5">
            <h3 className="text-[13px] text-muted">You confirmed</h3>
            <p className="text-sm text-muted">{r.consentText}</p>
          </div>
        </Card>

        <div className="flex flex-col gap-6">
          <Card className="flex flex-col gap-4 p-6">
            <h2 className="text-lg font-semibold">Status</h2>
            <ol className="flex flex-col gap-4">
              {r.timeline.map((t, i) => (
                <li key={`${t.at}-${i}`} className="flex gap-3">
                  <span
                    aria-hidden="true"
                    className="mt-1.5 size-2.5 shrink-0 rounded-full bg-primary"
                  />
                  <span className="flex flex-col gap-0.5">
                    <span className="text-sm font-semibold">{REFERRAL_STATUS_LABEL[t.status]}</span>
                    <span className="text-[13px] text-muted">{formatDateTime(t.at)}</span>
                  </span>
                </li>
              ))}
            </ol>
          </Card>

          {r.canWithdraw ? (
            <Card className="flex flex-col gap-3 p-6">
              {confirming ? (
                <>
                  <p className="text-sm font-semibold">Withdraw this referral?</p>
                  <p className="text-sm text-muted">This cannot be undone.</p>
                  <div className="flex flex-wrap gap-2.5">
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={withdraw.isPending}
                      onClick={() => withdraw.mutate(r.version)}
                    >
                      {withdraw.isPending ? 'Withdrawing…' : 'Yes, withdraw'}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setConfirming(false)}>
                      Keep it
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-sm text-muted">You can withdraw until HR shortlists.</p>
                  <Button
                    size="sm"
                    variant="danger"
                    className="self-start"
                    onClick={() => setConfirming(true)}
                  >
                    Withdraw referral
                  </Button>
                </>
              )}
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
