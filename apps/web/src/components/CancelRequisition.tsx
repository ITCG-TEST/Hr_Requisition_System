/** The requester cancels their own requisition, until the manager decides (question G, D-019). */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { cancelRequisitionSchema, type RequisitionDetail } from '@hr/shared';
import { api, ApiError } from '../lib/api';
import { Button } from './ui/button';
import { Alert, Card } from './ui/display';
import { Field, Textarea } from './ui/form-controls';

export function CancelRequisition({ requisition: r }: { requisition: RequisitionDetail }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();

  const cancel = useMutation({
    mutationFn: (body: object) =>
      api<RequisitionDetail>(`/requisitions/${r.id}/cancel`, { method: 'POST', body }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(['requisition', updated.id], updated);
      setOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['requisitions'] });
    },
    onError: async (err) => {
      // The manager decided meanwhile: show the latest state.
      if (err instanceof ApiError && err.status === 409) {
        await queryClient.invalidateQueries({ queryKey: ['requisition', r.id] });
      }
    },
  });

  // Keep the explanation visible even when cancelling is no longer possible.
  const failed = cancel.error ? <Alert tone="danger">{cancel.error.message}</Alert> : null;
  if (!r.allowedActions.includes('CANCEL')) return failed;

  if (!open) {
    return (
      <div className="flex flex-col items-start gap-3">
        {failed}
        <Button
          variant="danger"
          size="sm"
          onClick={() => {
            cancel.reset();
            setError(undefined);
            setOpen(true);
          }}
        >
          Cancel this requisition
        </Button>
      </div>
    );
  }

  return (
    <Card className="flex flex-col gap-4 p-6">
      <h2 className="text-lg font-semibold">Cancel {r.requestNo}?</h2>
      <p className="text-sm text-muted">
        {r.manager.name} will be told. This cannot be undone; you would have to raise a new
        requisition.
      </p>
      {failed}
      <Field label="Reason" required error={error} hint="Your manager and HR can see this.">
        {(id, d, invalid) => (
          <Textarea
            id={id}
            rows={2}
            maxLength={2000}
            aria-describedby={d}
            aria-invalid={invalid}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        )}
      </Field>
      <div className="flex flex-wrap justify-end gap-2.5">
        <Button
          variant="outline"
          size="sm"
          disabled={cancel.isPending}
          onClick={() => setOpen(false)}
        >
          Keep it
        </Button>
        <Button
          variant="danger"
          size="sm"
          disabled={cancel.isPending}
          onClick={() => {
            const check = cancelRequisitionSchema.safeParse({ reason, version: r.version });
            setError(check.error?.issues[0]?.message);
            if (check.success) cancel.mutate(check.data);
          }}
        >
          {cancel.isPending ? 'Cancelling…' : 'Yes, cancel it'}
        </Button>
      </div>
    </Card>
  );
}
