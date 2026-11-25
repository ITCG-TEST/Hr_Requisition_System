/**
 * The decision box on a requisition, for both approval stages:
 *
 *   MANAGER (Level 8): approve (goes to HR) · ask for changes · reject
 *   HR      (Level 9): approve for recruitment · ask the requester a question · reject
 *
 * Remarks are required for everything except approving (BR-017) — checked here
 * for instant feedback, and again by the API.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { hrDecisionSchema, managerDecisionSchema, type RequisitionDetail } from '@hr/shared';
import { api, ApiError } from '../lib/api';
import { Button } from './ui/button';
import { Alert, Card } from './ui/display';
import { Textarea } from './ui/form-controls';

const STAGES = {
  MANAGER: {
    action: 'MANAGER_DECIDE',
    endpoint: 'manager-decision',
    schema: managerDecisionSchema,
    returnDecision: 'CHANGES_REQUESTED',
    approveLabel: 'Approve and send to HR',
    returnLabel: 'Ask for changes',
    remarksHint: '(required to reject or ask for changes)',
    intro: (r: RequisitionDetail) =>
      `${r.requester.name} reports to you. Approving sends it to HR.`,
  },
  HR: {
    action: 'HR_DECIDE',
    endpoint: 'hr-decision',
    schema: hrDecisionSchema,
    returnDecision: 'CLARIFICATION_REQUIRED',
    approveLabel: 'Approve for recruitment',
    returnLabel: 'Ask requester a question',
    remarksHint: '(required to reject or ask a question)',
    intro: (r: RequisitionDetail) =>
      `Approved by ${r.manager.name}. Approving lets recruitment start; ${r.requester.name} and ${r.manager.name} are emailed.`,
  },
} as const;

export function DecisionPanel({
  requisition,
  stage,
}: {
  requisition: RequisitionDetail;
  stage: keyof typeof STAGES;
}) {
  const config = STAGES[stage];
  const queryClient = useQueryClient();
  const remarksId = useId();
  const [remarks, setRemarks] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);

  const decide = useMutation({
    mutationFn: (decision: string) =>
      api<RequisitionDetail>(`/requisitions/${requisition.id}/${config.endpoint}`, {
        method: 'POST',
        body: { decision, remarks: remarks.trim() || undefined, version: requisition.version },
      }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(['requisition', updated.id], updated);
      await queryClient.invalidateQueries({ queryKey: ['requisitions'] });
    },
    onError: async (err) => {
      // Someone else changed it: show the latest state.
      if (err instanceof ApiError && err.status === 409) {
        await queryClient.invalidateQueries({ queryKey: ['requisition', requisition.id] });
      }
    },
  });

  function submit(decision: string) {
    const check = config.schema.safeParse({
      decision,
      remarks: remarks.trim() || undefined,
      version: requisition.version,
    });
    if (!check.success) {
      setFieldError(check.error.issues[0]?.message ?? 'Please add remarks');
      return;
    }
    setFieldError(null);
    decide.mutate(decision);
  }

  const busy = decide.isPending;
  // No longer possible, e.g. cancelled or decided meanwhile: only the explanation stays.
  if (!requisition.allowedActions.includes(config.action)) {
    return decide.error ? <Alert tone="danger">{decide.error.message}</Alert> : null;
  }
  return (
    <Card className="flex flex-col gap-4 border-primary/40 p-6">
      <div>
        <h2 className="text-lg font-semibold">
          {stage === 'HR' ? 'HR decision' : 'Your decision'}
        </h2>
        <p className="text-sm text-muted">{config.intro(requisition)}</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={remarksId} className="text-sm font-semibold">
          Remarks <span className="font-normal text-muted">{config.remarksHint}</span>
        </label>
        <Textarea
          id={remarksId}
          rows={3}
          value={remarks}
          maxLength={2000}
          placeholder={`A note for ${requisition.requester.name}`}
          aria-invalid={fieldError ? true : undefined}
          aria-describedby={fieldError ? `${remarksId}-error` : undefined}
          onChange={(e) => {
            setRemarks(e.target.value);
            setFieldError(null);
          }}
        />
        {fieldError ? (
          <p id={`${remarksId}-error`} className="text-[13px] font-medium text-danger-ink">
            {fieldError}
          </p>
        ) : null}
      </div>
      {decide.error ? <Alert tone="danger">{decide.error.message}</Alert> : null}
      <div className="flex flex-wrap justify-end gap-2.5">
        <Button variant="danger" disabled={busy} onClick={() => submit('REJECTED')}>
          Reject
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => submit(config.returnDecision)}>
          {config.returnLabel}
        </Button>
        <Button disabled={busy} onClick={() => submit('APPROVED')}>
          {busy ? 'Saving…' : config.approveLabel}
        </Button>
      </div>
    </Card>
  );
}
