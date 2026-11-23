/**
 * Edit and resubmit, after the manager asked for changes (Level 8).
 * Shows the manager's remarks above the same form used to raise it.
 */
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import type { RequisitionDetail, RequisitionFormOptions } from '@hr/shared';
import { buttonVariants } from '../components/ui/button';
import { Alert, Spinner } from '../components/ui/display';
import { api, ApiError } from '../lib/api';
import { RequisitionForm } from './NewRequisitionPage';
import { NotFoundPage } from './StatusPages';

/** The latest "send it back" decision: the manager's changes, or HR's question. */
export function latestChangeRequest(r: RequisitionDetail) {
  return [...r.approvals]
    .reverse()
    .find((a) => a.decision === 'CHANGES_REQUESTED' || a.decision === 'CLARIFICATION_REQUIRED');
}

/** Where a resubmission goes: back to HR only after an HR question (D-008), else the manager. */
export function resubmitTarget(r: RequisitionDetail) {
  return r.hrStatus === 'CLARIFICATION_REQUIRED' ? 'HR' : r.manager.name;
}

export function changeRequestTitle(r: RequisitionDetail) {
  const ask = latestChangeRequest(r);
  if (ask?.stage === 'HR') return `HR asked a question (${ask.actor})`;
  return `${ask?.actor ?? r.manager.name} asked for changes`;
}

export function EditRequisitionPage() {
  const { id } = useParams();
  const requisition = useQuery({
    queryKey: ['requisition', id],
    queryFn: () => api<RequisitionDetail>(`/requisitions/${id}`),
  });
  const options = useQuery({
    queryKey: ['requisition-form-options'],
    queryFn: () => api<RequisitionFormOptions>('/requisitions/form-options'),
  });

  if (requisition.isPending || options.isPending) return <Spinner label="Loading the form…" />;
  if (requisition.isError) {
    if (requisition.error instanceof ApiError && requisition.error.status === 404) {
      return <NotFoundPage />;
    }
    return (
      <Alert tone="danger">Could not load this requisition. {requisition.error.message}</Alert>
    );
  }
  if (options.isError) {
    return <Alert tone="danger">Could not load the form. {options.error.message}</Alert>;
  }

  const r = requisition.data;
  // Only editable while the manager's "please change" is open. (No automatic redirect here:
  // it would race with the redirect after a successful resubmit and lose its confirmation.)
  if (!r.allowedActions.includes('RESUBMIT')) {
    return (
      <section className="flex max-w-lg flex-col items-start gap-4 py-10">
        <h1 className="text-2xl font-bold">{r.requestNo} can’t be edited now</h1>
        <p className="text-muted">It is not waiting for changes from you.</p>
        <Link to={`/requisitions/${r.id}`} className={buttonVariants({ variant: 'outline' })}>
          Open {r.requestNo}
        </Link>
      </section>
    );
  }
  const ask = latestChangeRequest(r);

  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <header className="flex flex-col gap-1">
        <Link
          to={`/requisitions/${r.id}`}
          className="text-sm text-primary underline-offset-4 hover:underline"
        >
          Back to {r.requestNo}
        </Link>
        <h1 className="text-[28px] font-bold">Edit and resubmit {r.requestNo}</h1>
        <p className="text-[15px] text-muted">
          After you resubmit, it goes back to {resubmitTarget(r)} for another review.
        </p>
      </header>
      {ask ? (
        <Alert tone="info" title={changeRequestTitle(r)}>
          “{ask.remarks}”
        </Alert>
      ) : null}
      <RequisitionForm options={options.data} existing={r} />
    </div>
  );
}
