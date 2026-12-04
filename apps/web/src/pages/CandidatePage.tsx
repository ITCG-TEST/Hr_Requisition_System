/**
 * One candidate (Module 2, D8): details, where the record came from, every application
 * with its screening, interviews, follow-ups, decisions and joining, referrals, import
 * rows and one timeline. Read only. Salaries and remarks only with
 * candidate.view_confidential (the API leaves them out otherwise).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import type { CandidateApplication, CandidateDetail } from '@hr/shared';
import { useAuth } from '../auth/AuthProvider';
import { ApplicationActions, useApplicationOptions } from '../components/ApplicationActions';
import { Button } from '../components/ui/button';
import { Alert, Badge, Card, Spinner } from '../components/ui/display';
import { Field, Select } from '../components/ui/form-controls';
import { api, ApiError } from '../lib/api';
import {
  CANDIDATE_ORIGIN_LABEL,
  FINAL_DECISION_LABEL,
  FINAL_DECISION_TONE,
  formatDate,
  formatDateTime,
  formatMoney,
  INTERVIEW_RESULT_LABEL,
  SCREENING_LABEL,
} from '../lib/format';
import { VERIFICATION_LABEL } from '../lib/import-format';
import { NotFoundPage } from './StatusPages';

const when = (at: string, dateOnly: boolean) => (dateOnly ? formatDate(at) : formatDateTime(at));

export function CandidatePage() {
  const { id } = useParams();
  const from = useLocation().state as { list?: string } | null;
  const { can } = useAuth();
  const query = useQuery({
    queryKey: ['candidates', 'one', id],
    queryFn: () => api<CandidateDetail>(`/candidates/${id}`),
  });

  if (query.isPending) return <Spinner />;
  if (query.isError) {
    if (query.error instanceof ApiError && query.error.status === 404) return <NotFoundPage />;
    return <Alert tone="danger">Could not load this candidate. {query.error.message}</Alert>;
  }
  const c = query.data;
  const money = (n: number | null) =>
    n === null ? '–' : (formatMoney(String(n), c.salary?.currency ?? 'INR') ?? '–');
  const per =
    c.salary?.period === 'YEAR' ? ' a year' : c.salary?.period === 'MONTH' ? ' a month' : '';
  const facts: [string, string | null][] = [
    ['Phone', c.phone],
    ['Email', c.email],
    ['Location', c.currentLocation],
    ['Current company', c.currentCompany],
    ['Current designation', c.currentDesignation],
    ['Qualification', c.qualification],
    ['Domain', c.domain],
    [
      'Experience',
      [c.totalExperienceYears !== null ? `${c.totalExperienceYears} years` : null, c.experienceBand]
        .filter(Boolean)
        .join(' · ') || null,
    ],
    ['Notice period', c.noticePeriodDays !== null ? `${c.noticePeriodDays} days` : null],
    ['Source', c.source],
    ['Received', c.receivedDate ? formatDate(c.receivedDate) : null],
    ['Reason for change', c.reasonForJobChange],
  ];

  return (
    <div className="flex max-w-6xl flex-col gap-6">
      <Link
        to={{ pathname: '/candidates', search: from?.list ?? '' }}
        className="text-sm text-primary underline-offset-4 hover:underline"
      >
        Back to recruitment data
      </Link>

      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-sm text-muted">
            {c.candidateNo} · {CANDIDATE_ORIGIN_LABEL[c.origin]} · created by {c.createdBy},{' '}
            {formatDateTime(c.createdAt)}
          </p>
          <h1 className="text-[28px] font-bold break-words">{c.fullName}</h1>
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card className="flex flex-col gap-6 p-6">
            <h2 className="text-lg font-semibold">Details</h2>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
              {facts.map(([label, value]) => (
                <div key={label} className="min-w-0">
                  <dt className="text-[13px] text-muted">{label}</dt>
                  <dd className="mt-0.5 font-medium break-words">{value || '–'}</dd>
                </div>
              ))}
              <div className="min-w-0">
                <dt className="text-[13px] text-muted">Salary (current → expected)</dt>
                <dd className="mt-0.5 font-medium break-words">
                  {c.salaryHidden
                    ? 'Recorded; only HR with access to salaries sees it'
                    : c.salary
                      ? `${money(c.salary.current)} → ${money(c.salary.expected)}${per}`
                      : '–'}
                </dd>
              </div>
              {c.linkedinUrl ? (
                <div className="min-w-0">
                  <dt className="text-[13px] text-muted">LinkedIn</dt>
                  <dd className="mt-0.5 font-medium break-all">
                    <a
                      href={c.linkedinUrl}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="text-primary-ink underline underline-offset-4"
                    >
                      {c.linkedinUrl}
                    </a>
                  </dd>
                </div>
              ) : null}
            </dl>
          </Card>

          <section aria-labelledby="apps" className="flex flex-col gap-4">
            <h2 id="apps" className="text-lg font-semibold">
              Applications ({c.applications.length})
            </h2>
            {c.applications.length === 0 ? (
              <Card className="p-6 text-muted">Not considered for a position yet.</Card>
            ) : (
              c.applications.map((a) => <ApplicationCard key={a.id} a={a} candidateId={c.id} />)
            )}
            <AddToRequisition candidate={c} />
          </section>
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          {c.referrals.length > 0 ? (
            <Card className="flex flex-col gap-3 p-6">
              <h2 className="text-lg font-semibold">Referrals</h2>
              <ul className="flex flex-col gap-2 text-sm">
                {c.referrals.map((r) => (
                  <li key={r.id}>
                    {can('referral.manage') ? (
                      <Link
                        to={`/referrals/manage/${r.id}`}
                        className="font-semibold text-primary-ink underline-offset-4 hover:underline"
                      >
                        {r.referralNo}
                      </Link>
                    ) : (
                      <span className="font-semibold">{r.referralNo}</span>
                    )}{' '}
                    by {r.referrer}, {formatDate(r.createdAt)}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          {c.importRows.length > 0 ? (
            <Card className="flex flex-col gap-3 p-6">
              <h2 className="text-lg font-semibold">From old data</h2>
              <ul className="flex flex-col gap-2 text-sm">
                {c.importRows.map((r) => (
                  <li key={r.id} className="break-words">
                    {can('import.manage') ? (
                      <Link
                        to={`/imports/${r.batchId}`}
                        className="font-semibold text-primary-ink underline-offset-4 hover:underline"
                      >
                        {r.fileName}
                      </Link>
                    ) : (
                      <span className="font-semibold">{r.fileName}</span>
                    )}
                    , row {r.rowNumber}: {VERIFICATION_LABEL[r.status].toLowerCase()}
                    {r.verifiedBy && r.verifiedAt
                      ? ` by ${r.verifiedBy}, ${formatDate(r.verifiedAt)}`
                      : ''}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          <Card className="flex flex-col gap-4 p-6">
            <h2 className="text-lg font-semibold">Timeline</h2>
            <ol className="flex flex-col gap-4">
              {c.timeline.map((t, i) => (
                <li key={`${t.at}-${i}`} className="flex gap-3">
                  <span
                    aria-hidden="true"
                    className="mt-1.5 size-2.5 shrink-0 rounded-full bg-primary"
                  />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-sm font-semibold break-words">{t.text}</span>
                    <span className="text-[13px] text-muted">
                      {t.by ? `${t.by} · ` : ''}
                      {when(t.at, t.dateOnly)}
                    </span>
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

/** Adds the candidate to a requisition that is recruiting (C2). */
function AddToRequisition({ candidate: c }: { candidate: CandidateDetail }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [requisitionId, setRequisitionId] = useState('');
  const options = useApplicationOptions(open);
  const taken = new Set(c.applications.flatMap((a) => (a.requisition ? [a.requisition.id] : [])));
  const add = useMutation({
    mutationFn: () =>
      api<CandidateDetail>(`/candidates/${c.id}/applications`, {
        method: 'POST',
        body: { requisitionId },
      }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(['candidates', 'one', c.id], updated);
      setOpen(false);
      setRequisitionId('');
      await queryClient.invalidateQueries({ queryKey: ['candidates'] });
    },
  });
  if (!open) {
    return (
      <Button variant="outline" className="self-start" onClick={() => setOpen(true)}>
        Add to a requisition
      </Button>
    );
  }
  const choices = options.data?.requisitions.filter((r) => !taken.has(r.id)) ?? [];
  return (
    <Card className="flex flex-col gap-3 p-6">
      <h3 className="font-semibold">Add to a requisition</h3>
      {options.data && choices.length === 0 ? (
        <p className="text-sm text-muted">No other requisition is recruiting now.</p>
      ) : (
        <Field label="Requisition (approved and recruiting)">
          {(id) => (
            <Select
              id={id}
              value={requisitionId}
              onChange={(e) => setRequisitionId(e.target.value)}
            >
              <option value="">Choose…</option>
              {choices.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      )}
      {add.isError ? <Alert tone="danger">{add.error.message}</Alert> : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!requisitionId || add.isPending} onClick={() => add.mutate()}>
          {add.isPending ? 'Adding…' : 'Add'}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setOpen(false)}>
          Close
        </Button>
      </div>
    </Card>
  );
}

function ApplicationCard({ a, candidateId }: { a: CandidateApplication; candidateId: string }) {
  const facts: [string, string | null][] = [
    ['Request', a.requisition?.requestNo ?? a.legacyRequestRef],
    ['Recruiter', a.recruiter],
    ['Source', a.source],
    ['Referral', a.referralNo],
    [
      'From old data',
      a.fromImport ? `${a.fromImport.fileName}, row ${a.fromImport.rowNumber}` : null,
    ],
    ['Added', formatDate(a.createdAt)],
  ];
  return (
    <Card className="flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="font-semibold break-words">
          {a.jobRole ?? 'Position not recorded'}
          {a.isLegacy ? (
            <span className="ml-2 text-[13px] font-normal text-muted">old data</span>
          ) : null}
        </h3>
        <Badge tone={FINAL_DECISION_TONE[a.finalDecision]}>
          {FINAL_DECISION_LABEL[a.finalDecision]}
        </Badge>
      </div>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
        {facts
          .filter(([, v]) => v)
          .map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-[13px] text-muted">{label}</dt>
              <dd className="break-words">{value}</dd>
            </div>
          ))}
      </dl>
      <Steps
        title="Screening"
        items={a.screenings.map((s) => ({
          what: SCREENING_LABEL[s.status],
          when: s.screenedOn ? formatDate(s.screenedOn) : null,
          by: s.by,
          remarks: s.remarks,
        }))}
      />
      <Steps
        title="Interviews"
        items={a.interviews.map((i) => ({
          what: `Round ${i.round}: ${INTERVIEW_RESULT_LABEL[i.result]}${i.status === 'CANCELLED' ? ' (cancelled)' : ''}`,
          when: i.at ? when(i.at, i.timeUnknown) : null,
          by: i.interviewer,
          remarks: i.remarks,
        }))}
      />
      <Steps
        title="Follow-ups"
        items={a.followUps.map((f) => ({
          what: f.outcome ?? 'Contacted',
          when: when(f.at, f.timeUnknown),
          by: f.by,
          remarks:
            [f.remarks, f.nextFollowUpOn ? `next: ${formatDate(f.nextFollowUpOn)}` : null]
              .filter(Boolean)
              .join(' · ') || null,
        }))}
      />
      <Steps
        title="Decisions"
        items={a.decisions.map((d) => ({
          what: FINAL_DECISION_LABEL[d.decision],
          when: formatDateTime(d.at),
          by: d.by,
          remarks: d.remarks,
        }))}
      />
      {a.joining ? (
        <Steps
          title="Joining"
          items={[
            {
              what: a.joining.status === 'JOINED' ? 'Joined' : 'Did not join',
              when: a.joining.joiningDate
                ? formatDate(a.joining.joiningDate)
                : a.joining.dateUnknown
                  ? 'date not known'
                  : null,
              by: null,
              remarks: [a.joining.reason, a.joining.remarks].filter(Boolean).join(' · ') || null,
            },
          ]}
        />
      ) : null}
      <ApplicationActions application={a} candidateId={candidateId} />
    </Card>
  );
}

function Steps({
  title,
  items,
}: {
  title: string;
  items: { what: string; when: string | null; by: string | null; remarks: string | null }[];
}) {
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <h4 className="text-[13px] font-semibold text-muted">{title}</h4>
      <ul className="flex flex-col gap-2 text-sm">
        {items.map((s, i) => (
          <li key={i} className="flex flex-col">
            <span className="font-medium break-words">{s.what}</span>
            <span className="text-[13px] text-muted">
              {[s.when, s.by].filter(Boolean).join(' · ')}
            </span>
            {s.remarks ? (
              <span className="break-words whitespace-pre-line">{s.remarks}</span>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
