/** HR: one referral with its resume, possible duplicates, history and actions (Module 3, R5). */
import { useMutation, useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { Link, useLocation, useParams } from 'react-router';
import type { HrReferralDetail } from '@hr/shared';
import { HrReferralPanel } from '../components/HrReferralPanel';
import { ReferralRecruitmentPanel } from '../components/ReferralRecruitmentPanel';
import { ReferralStages } from '../components/ReferralStages';
import { Button } from '../components/ui/button';
import { Alert, Badge, Card, Spinner } from '../components/ui/display';
import { api, ApiError, download } from '../lib/api';
import {
  formatDateTime,
  formatDay,
  matchText,
  REFERRAL_CATEGORY_LABEL,
  REFERRAL_STATUS_LABEL,
  REFERRAL_STATUS_TONE,
} from '../lib/format';
import { NotFoundPage } from './StatusPages';

const size = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export function HrReferralDetailPage() {
  const { id } = useParams();
  // The filters of the list this was opened from.
  const from = useLocation().state as { list?: string } | null;
  const query = useQuery({
    queryKey: ['hr-referral', id],
    queryFn: () => api<HrReferralDetail>(`/referrals/manage/${id}`),
  });
  const resume = useMutation({
    mutationFn: (name: string) => download(`/referrals/manage/${id}/resume`, name),
  });

  if (query.isPending) return <Spinner />;
  if (query.isError) {
    if (query.error instanceof ApiError && query.error.status === 404) return <NotFoundPage />;
    return <Alert tone="danger">Could not load this referral. {query.error.message}</Alert>;
  }
  const r = query.data;
  const position = [r.position, r.requestNo].filter(Boolean).join(' · ');
  const facts: [string, string][] = [
    ['Referred by', r.referrerName],
    ['Type', REFERRAL_CATEGORY_LABEL[r.category]],
    [
      r.linkedRequisition ? 'Linked to' : 'Position',
      r.linkedRequisition?.name ?? (position || 'No particular vacancy'),
    ],
    ['Domain', r.domain],
    ['Contact number', r.phone],
    ['Email', r.email],
    ['Current designation', r.currentDesignation ?? 'Fresher'],
    ['Experience', `${r.experienceYears} ${r.experienceYears === 1 ? 'year' : 'years'}`],
    ['Preferred locations', r.preferredLocations.join(', ')],
    ['Skills', r.skills.join(', ')],
  ];
  const matchCount = r.matches.candidates.length + r.matches.referrals.length;

  return (
    <div className="flex max-w-6xl flex-col gap-6">
      <Link
        to={{ pathname: '/referrals/manage', search: from?.list ?? '' }}
        className="text-sm text-primary underline-offset-4 hover:underline"
      >
        Back to all referrals
      </Link>

      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-sm text-muted">
            {r.referralNo} · submitted {formatDateTime(r.submittedAt)}
          </p>
          <h1 className="text-[28px] font-bold break-words">{r.candidateName}</h1>
        </div>
        <Badge tone={REFERRAL_STATUS_TONE[r.status]}>{REFERRAL_STATUS_LABEL[r.status]}</Badge>
      </header>

      <ReferralStages timeline={r.timeline} />

      {r.isOwn ? (
        <Alert tone="info" title="You submitted this referral">
          Another HR user must handle it. HR’s notes are hidden from you here.
        </Alert>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card className="flex flex-col gap-6 p-6">
            <h2 className="text-lg font-semibold">What was submitted</h2>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
              {facts.map(([label, value]) => (
                <div key={label} className="min-w-0">
                  <dt className="text-[13px] text-muted">{label}</dt>
                  <dd className="mt-0.5 font-medium break-words">{value || '–'}</dd>
                </div>
              ))}
            </dl>
            <div className="flex flex-col gap-2">
              <h3 className="text-[13px] text-muted">Resume</h3>
              {r.resume ? (
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={resume.isPending}
                    onClick={() => resume.mutate(r.resume?.fileName ?? 'resume')}
                  >
                    <Download aria-hidden />
                    {resume.isPending ? 'Downloading…' : 'Download resume'}
                  </Button>
                  <span className="min-w-0 text-sm break-all">
                    {r.resume.fileName}{' '}
                    <span className="text-muted">({size(r.resume.sizeBytes)})</span>
                  </span>
                </div>
              ) : (
                <p>–</p>
              )}
              <p className="text-[13px] text-muted">
                Files are not virus scanned. Each download is recorded.
              </p>
              {resume.error ? <Alert tone="danger">{resume.error.message}</Alert> : null}
            </div>
            {r.remarks ? (
              <div className="flex flex-col gap-1.5">
                <h3 className="text-[13px] text-muted">Referrer’s remarks</h3>
                <p className="break-words whitespace-pre-line">{r.remarks}</p>
              </div>
            ) : null}
            <div className="flex flex-col gap-1.5">
              <h3 className="text-[13px] text-muted">
                Consent confirmed by the referrer · {formatDateTime(r.consent.at)} (
                {r.consent.version})
              </h3>
              <p className="text-sm text-muted">{r.consent.text}</p>
            </div>
          </Card>

          {matchCount > 0 ? (
            <Card className="flex flex-col gap-4 p-6">
              <div className="flex flex-col gap-1">
                <h2 className="text-lg font-semibold">
                  {r.possibleDuplicate ? 'Possible duplicates' : 'Earlier referrals'}
                </h2>
                <p className="text-sm text-muted">
                  Same phone number or email. Please check; nothing is merged automatically.
                </p>
              </div>
              <ul className="flex flex-col divide-y divide-subtle">
                {r.matches.candidates.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-start gap-x-4 gap-y-1 py-3">
                    <span className="min-w-0 flex-1 basis-56">
                      <span className="block font-semibold break-words">{c.fullName}</span>
                      <span className="block text-sm text-muted">Candidate {c.candidateNo}</span>
                    </span>
                    <Badge tone="warning">{matchText(c.matchedOn)}</Badge>
                  </li>
                ))}
                {r.matches.referrals.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-start gap-x-4 gap-y-1 py-3">
                    <span className="min-w-0 flex-1 basis-56">
                      <Link
                        to={`/referrals/manage/${o.id}`}
                        className="font-semibold break-words text-primary-ink underline-offset-4 hover:underline"
                      >
                        {o.candidateName} · {o.referralNo}
                      </Link>
                      <span className="block text-sm text-muted">
                        {REFERRAL_STATUS_LABEL[o.status]} · referred by {o.referrerName} ·{' '}
                        {formatDay(o.submittedAt)}
                      </span>
                    </span>
                    <Badge tone={r.possibleDuplicate ? 'warning' : 'neutral'}>
                      {matchText(o.matchedOn)}
                    </Badge>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          {/* Starts fresh when moving to another referral. */}
          {r.isOwn ? null : <HrReferralPanel key={`handle-${r.id}`} referral={r} />}
          {r.isOwn ? null : <ReferralRecruitmentPanel key={`recruit-${r.id}`} referral={r} />}

          <Card className="flex flex-col gap-4 p-6">
            <h2 className="text-lg font-semibold">History</h2>
            <ol className="flex flex-col gap-4">
              {r.history.map((h, i) => (
                <li key={`${h.at}-${i}`} className="flex gap-3">
                  <span
                    aria-hidden="true"
                    className={`mt-1.5 size-2.5 shrink-0 rounded-full ${h.isNote ? 'bg-border-strong' : 'bg-primary'}`}
                  />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-sm font-semibold">
                      {h.isNote ? 'Internal note' : REFERRAL_STATUS_LABEL[h.status]}
                    </span>
                    <span className="text-[13px] text-muted">
                      {h.by ? `${h.by} · ` : ''}
                      {formatDateTime(h.at)}
                    </span>
                    {h.remarks ? (
                      <span className="text-sm break-words whitespace-pre-line">{h.remarks}</span>
                    ) : null}
                  </span>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </div>
  );
}
