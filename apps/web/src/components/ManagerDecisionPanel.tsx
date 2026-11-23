/**
 * The manager's decision box on a requisition (prototype screen 4):
 * approve (goes to HR) · ask for changes · reject. Remarks are required for
 * the last two (BR-017) — checked here for instant feedback, and by the API.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { managerDecisionSchema, type ManagerDecision, type RequisitionDetail } from '@hr/shared';
import { api, ApiError } from '../lib/api';
import { Button } from './ui/button';
import { Alert, Card } from './ui/display';
import { Textarea } from './ui/form-controls';

export function ManagerDecisionPanel({ requisition }: { requisition: RequisitionDetail }) {
  const queryClient = useQueryClient();
  const remarksId = useId();
  const [remarks, setRemarks] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);

  const decide = useMutation({
    mutationFn: (decision: ManagerDecision) =>
      api<RequisitionDetail>(`/requisitions/${requisition.id}/manager-decision`, {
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

  function submit(decision: ManagerDecision) {
    const check = managerDecisionSchema.safeParse({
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
  return (
    <Card className="flex flex-col gap-4 border-primary/40 p-6">
      <div>
        <h2 className="text-lg font-semibold">Your decision</h2>
        <p className="text-sm text-muted">
          {requisition.requester.name} reports to you. Approving sends it to HR.
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={remarksId} className="text-sm font-semibold">
          Remarks{' '}
          <span className="font-normal text-muted">(required to reject or ask for changes)</span>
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
        <Button variant="outline" disabled={busy} onClick={() => submit('CHANGES_REQUESTED')}>
          Ask for changes
        </Button>
        <Button disabled={busy} onClick={() => submit('APPROVED')}>
          {busy ? 'Saving…' : 'Approve and send to HR'}
        </Button>
      </div>
    </Card>
  );
}
