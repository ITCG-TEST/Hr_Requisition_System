/**
 * One requisition: where it is in the approval flow, all its details, and
 * its activity history. Opened by the requester now; the manager and HR
 * screens (Levels 8–9) reuse it.
 */
import { useQuery } from '@tanstack/react-query';
import { Check, Circle, X } from 'lucide-react';
import { Link, useLocation, useParams } from 'react-router';
import type { RequisitionDetail } from '@hr/shared';
import { useAuth, useCurrentUser } from '../auth/AuthProvider';
import { CancelRequisition } from '../components/CancelRequisition';
import { DecisionPanel } from '../components/DecisionPanel';
import { canManageRecruitment, RecruitmentPanel } from '../components/RecruitmentPanel';
import { buttonVariants } from '../components/ui/button';
import { Alert, Badge, Card, Spinner } from '../components/ui/display';
import { api, ApiError } from '../lib/api';
import {
  EVENT_LABEL,
  formatDate,
  formatDateTime,
  formatExperience,
  formatMoney,
  HIRING_TYPE_LABEL,
  HR_STATUS_LABEL,
  MANAGER_STATUS_LABEL,
  overallStatus,
  PRIORITY_LABEL,
  RECRUITMENT_STATUS_LABEL,
} from '../lib/format';
import { cn } from '../lib/utils';
import { changeRequestTitle, latestChangeRequest, resubmitTarget } from './EditRequisitionPage';
import { NotFoundPage } from './StatusPages';

type StepState = 'done' | 'current' | 'failed' | 'todo';

function steps(r: RequisitionDetail): { label: string; detail: string; state: StepState }[] {
  // Cancelled by the requester: nobody is asked any more.
  const cancelledEarly = r.recruitmentStatus === 'CANCELLED' && r.hrStatus !== 'APPROVED';
  const manager: StepState =
    r.managerStatus === 'APPROVED'
      ? 'done'
      : r.managerStatus === 'REJECTED'
        ? 'failed'
        : cancelledEarly
          ? 'todo'
          : 'current';
  const hr: StepState =
    r.hrStatus === 'APPROVED'
      ? 'done'
      : r.hrStatus === 'REJECTED'
        ? 'failed'
        : r.hrStatus === 'NOT_STARTED'
          ? 'todo'
          : 'current';
  const recruitment: StepState = ['COMPLETED', 'CLOSED'].includes(r.recruitmentStatus)
    ? 'done'
    : r.recruitmentStatus === 'CANCELLED'
      ? 'failed'
      : r.hrStatus === 'APPROVED'
        ? 'current'
        : 'todo';
  return [
    { label: 'Raised', detail: formatDateTime(r.requirementReceivedAt), state: 'done' },
    {
      label: 'Manager',
      detail:
        cancelledEarly && r.managerStatus === 'PENDING'
          ? `${r.manager.name} · Not needed`
          : `${r.manager.name} · ${MANAGER_STATUS_LABEL[r.managerStatus]}`,
      state: manager,
    },
    { label: 'HR', detail: HR_STATUS_LABEL[r.hrStatus], state: hr },
    {
      label: 'Recruitment',
      detail: RECRUITMENT_STATUS_LABEL[r.recruitmentStatus],
      state: recruitment,
    },
  ];
}

const stepStyle: Record<StepState, string> = {
  done: 'bg-primary text-white',
  current: 'border-2 border-primary bg-surface text-primary',
  failed: 'bg-danger-ink text-white',
  todo: 'border-2 border-border-strong bg-surface text-muted',
};

export function RequisitionDetailPage() {
  const { id } = useParams();
  const location = useLocation();
  const flash = location.state as { justSubmitted?: boolean; justResubmitted?: boolean } | null;
  const user = useCurrentUser();
  const { can } = useAuth();

  const query = useQuery({
    queryKey: ['requisition', id],
    queryFn: () => api<RequisitionDetail>(`/requisitions/${id}`),
    retry: (count, err) => !(err instanceof ApiError && err.status === 404) && count < 2,
  });

  if (query.isPending) return <Spinner />;
  if (query.isError) {
    if (query.error instanceof ApiError && query.error.status === 404) return <NotFoundPage />;
    return <Alert tone="danger">Could not load this requisition. {query.error.message}</Alert>;
  }

  const r = query.data;
  const status = overallStatus(r);
  const changeRequest = latestChangeRequest(r);
  const budgetFrom = formatMoney(r.salaryBudgetMin, r.salaryCurrency);
  const budgetTo = formatMoney(r.salaryBudgetMax, r.salaryCurrency);
  const budget =
    budgetFrom && budgetTo
      ? `${budgetFrom} – ${budgetTo}`
      : (budgetFrom ?? budgetTo ?? 'Not given');

  const activity = [
    ...r.history.map((h) => ({
      at: h.occurredAt,
      title: EVENT_LABEL[h.eventType] ?? h.eventType,
      who: h.actor,
      remarks: h.remarks,
    })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  return (
    <div className="flex max-w-5xl flex-col gap-6">
      {r.manager.id === user.id && r.requester.id !== user.id ? (
        <Link to="/approvals" className="text-sm text-primary underline-offset-4 hover:underline">
          Back to approvals
        </Link>
      ) : r.hrStatus === 'APPROVED' && can('recruitment.manage') ? (
        <Link to="/recruitment" className="text-sm text-primary underline-offset-4 hover:underline">
          Back to recruitment
        </Link>
      ) : r.requester.id !== user.id && can('requisition.hr_queue') ? (
        <Link
          to="/hr-approvals"
          className="text-sm text-primary underline-offset-4 hover:underline"
        >
          Back to HR approvals
        </Link>
      ) : (
        <Link to="/" className="text-sm text-primary underline-offset-4 hover:underline">
          Back to dashboard
        </Link>
      )}

      {flash?.justResubmitted ? (
        <Alert
          tone="info"
          title={`${r.requestNo} has been sent back to ${r.hrStatus === 'PENDING' && r.managerStatus === 'APPROVED' ? 'HR' : r.manager.name}`}
        >
          Your changes are saved and it will be reviewed again.
        </Alert>
      ) : null}

      {r.allowedActions.includes('RESUBMIT') ? (
        <Alert tone="info" title={changeRequestTitle(r)}>
          {changeRequest?.remarks ? <p>“{changeRequest.remarks}”</p> : null}
          <Link
            to={`/requisitions/${r.id}/edit`}
            className={cn(buttonVariants({ size: 'sm' }), 'mt-3')}
          >
            Edit and resubmit to {resubmitTarget(r)}
          </Link>
        </Alert>
      ) : null}

      {flash?.justSubmitted ? (
        <Alert tone="info" title={`Requisition ${r.requestNo} has been sent to ${r.manager.name}`}>
          Your manager will be emailed. You’ll get an email when they decide. You can follow its
          progress here or on your dashboard.
        </Alert>
      ) : null}

      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-sm text-muted">
            {r.requestNo} · raised by {r.requester.name} on {formatDate(r.requisitionDate)}
          </p>
          <h1 className="text-[28px] font-bold">{r.jobRole}</h1>
          <p className="text-[15px] text-muted">
            {r.department} · {r.vacancyCount} {r.vacancyCount === 1 ? 'vacancy' : 'vacancies'}
            {r.positionsFilled > 0 ? ` · ${r.positionsFilled} filled` : ''}
            {r.positionsCancelled > 0 ? ` · ${r.positionsCancelled} cancelled` : ''}
          </p>
        </div>
        <Badge tone={status.tone}>{status.label}</Badge>
      </header>

      {/* These show themselves only when the server allows the action. */}
      <DecisionPanel key={`manager-${r.id}`} requisition={r} stage="MANAGER" />
      <DecisionPanel key={`hr-${r.id}`} requisition={r} stage="HR" />
      {canManageRecruitment(r) ? <RecruitmentPanel requisition={r} /> : null}
      <CancelRequisition key={`cancel-${r.id}`} requisition={r} />

      <Card className="p-6">
        <h2 className="sr-only">Progress</h2>
        <ol className="grid grid-cols-1 gap-5 sm:grid-cols-4">
          {steps(r).map((s) => (
            <li key={s.label} className="flex items-start gap-3">
              <span
                className={cn(
                  'flex size-8 shrink-0 items-center justify-center rounded-full',
                  stepStyle[s.state],
                )}
              >
                {s.state === 'done' ? (
                  <Check className="size-4" aria-hidden />
                ) : s.state === 'failed' ? (
                  <X className="size-4" aria-hidden />
                ) : (
                  <Circle className="size-2.5 fill-current" aria-hidden />
                )}
              </span>
              <span className="flex flex-col">
                <span className="font-semibold">{s.label}</span>
                <span className="text-sm text-muted">{s.detail}</span>
              </span>
            </li>
          ))}
        </ol>
      </Card>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card className="flex flex-col gap-6 p-6">
          <h2 className="text-lg font-semibold">Details</h2>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
            {(
              [
                ['Hiring type', HIRING_TYPE_LABEL[r.hiringType]],
                ['Priority', PRIORITY_LABEL[r.priority]],
                ['Experience', formatExperience(r.minExperienceYears, r.maxExperienceYears)],
                ['Budget per year', budget],
                ['Location', r.location.name],
                ['Domain', r.domain.name],
                ['Employment type', r.employmentType.name],
                ['Reporting manager', r.manager.name],
                ['Recruiter', r.recruiter?.name ?? 'Not assigned yet'],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <dt className="text-[13px] text-muted">{label}</dt>
                <dd className="mt-0.5 font-medium">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-col gap-2">
            <h3 className="text-[13px] text-muted">Required skills</h3>
            <ul className="flex flex-wrap gap-2">
              {r.requiredSkills.map((s) => (
                <li
                  key={s}
                  className="rounded-full bg-primary-soft px-3 py-1 text-sm font-medium text-primary-ink"
                >
                  {s}
                </li>
              ))}
            </ul>
          </div>
          {(
            [
              ['Reason for hiring', r.reasonForHiring],
              ['Job description', r.jobDescription],
              ['Remarks', r.remarks],
            ] as const
          ).map(([label, text]) =>
            text ? (
              <div key={label} className="flex flex-col gap-1.5">
                <h3 className="text-[13px] text-muted">{label}</h3>
                <p className="leading-relaxed whitespace-pre-line">{text}</p>
              </div>
            ) : null,
          )}
        </Card>

        <Card className="flex flex-col gap-4 p-6">
          <h2 className="text-lg font-semibold">Activity</h2>
          <ol className="flex flex-col gap-4">
            {activity.map((a, i) => (
              <li key={`${a.at}-${i}`} className="flex gap-3">
                <span
                  aria-hidden="true"
                  className="mt-1.5 size-2.5 shrink-0 rounded-full bg-primary"
                />
                <span className="flex flex-col gap-0.5">
                  <span className="text-sm font-semibold">{a.title}</span>
                  <span className="text-[13px] text-muted">
                    {a.who ? `${a.who} · ` : ''}
                    {formatDateTime(a.at)}
                  </span>
                  {a.remarks ? <span className="text-sm">“{a.remarks}”</span> : null}
                </span>
              </li>
            ))}
          </ol>
        </Card>
      </div>
    </div>
  );
}
