/**
 * HR's actions on a referral (Module 3, R5): status, internal note, link to a
 * requisition. Shows only what the server says is possible now.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  hrReferralNoteSchema,
  hrReferralStatusSchema,
  linkRequisitionSchema,
  type HrReferralDetail,
  type ReferralStatus,
  type RequisitionOption,
} from '@hr/shared';
import { api, ApiError } from '../lib/api';
import { Button } from './ui/button';
import { Alert, Card } from './ui/display';
import { Field, Select, Textarea } from './ui/form-controls';

const ACTION: Record<ReferralStatus, string> = {
  SUBMITTED: 'Submit',
  HR_REVIEW: 'Start HR review',
  SHORTLISTED: 'Shortlist',
  INTERVIEW: 'Move to interview',
  SELECTED: 'Mark as selected',
  JOINED: 'Mark as joined',
  REJECTED: 'Reject',
  WITHDRAWN: 'Record withdrawal',
};
const FINAL: ReferralStatus[] = ['JOINED', 'REJECTED', 'WITHDRAWN'];
const SCHEMA = {
  status: hrReferralStatusSchema,
  notes: hrReferralNoteSchema,
  'link-requisition': linkRequisitionSchema,
};
type Action = keyof typeof SCHEMA;

export function HrReferralPanel({ referral: r }: { referral: HrReferralDetail }) {
  const queryClient = useQueryClient();
  const [target, setTarget] = useState<ReferralStatus | null>(null);
  const [remarks, setRemarks] = useState('');
  const [note, setNote] = useState('');
  const [requisitionId, setRequisitionId] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const requisitions = useQuery({
    queryKey: ['referral-requisition-options'],
    queryFn: () => api<RequisitionOption[]>('/referrals/manage/requisition-options'),
    enabled: r.canLinkRequisition,
  });

  const act = useMutation({
    mutationFn: ({ action, body }: { action: Action; body: object }) =>
      api<HrReferralDetail>(`/referrals/manage/${r.id}/${action}`, { method: 'POST', body }),
    onSuccess: async (updated, { action }) => {
      queryClient.setQueryData(['hr-referral', updated.id], updated);
      if (action === 'status') {
        setTarget(null);
        setRemarks('');
      }
      if (action === 'notes') setNote('');
      if (action === 'link-requisition') setRequisitionId('');
      await queryClient.invalidateQueries({ queryKey: ['hr-referrals'] });
    },
    onError: async (err) => {
      if (!(err instanceof ApiError)) return;
      setErrors(Object.fromEntries(err.details.map((d) => [d.path, d.message])));
      // Someone else changed it: show the latest state; what was typed is kept.
      if (err.status === 409) {
        await queryClient.invalidateQueries({ queryKey: ['hr-referral', r.id] });
      }
    },
  });

  function submit(action: Action, input: object) {
    act.reset();
    const check = SCHEMA[action].safeParse({ ...input, version: r.version });
    if (!check.success) {
      setErrors(Object.fromEntries(check.error.issues.map((i) => [i.path.join('.'), i.message])));
      return;
    }
    setErrors({});
    act.mutate({ action, body: check.data });
  }

  const busy = act.isPending;
  const error =
    act.error && !(act.error instanceof ApiError && act.error.details.length > 0)
      ? act.error.message
      : null;
  // After a reload the chosen status may no longer be possible.
  const chosen = target && r.nextStatuses.includes(target) ? target : null;

  return (
    <Card className="flex flex-col gap-6 border-primary/40 p-6">
      <h2 className="text-lg font-semibold">Handle this referral</h2>
      {error ? <Alert tone="danger">{error}</Alert> : null}

      <div className="flex flex-col gap-3">
        {r.nextStatuses.length === 0 ? (
          <p className="text-sm text-muted">
            This referral is closed. Its status can no longer change.
          </p>
        ) : chosen ? (
          <div className="flex flex-col gap-4 rounded-lg border border-border p-4">
            <h3 className="font-semibold">{ACTION[chosen]}</h3>
            <Field
              label={chosen === 'REJECTED' ? 'Reason' : 'Remarks'}
              required={chosen === 'REJECTED'}
              error={errors['remarks']}
              hint={`Only HR sees this. The referrer is told the new status.${FINAL.includes(chosen) ? ' This cannot be undone.' : ''}`}
            >
              {(id, d, invalid) => (
                <Textarea
                  id={id}
                  rows={2}
                  maxLength={2000}
                  aria-describedby={d}
                  aria-invalid={invalid}
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                />
              )}
            </Field>
            <div className="flex flex-wrap justify-end gap-2.5">
              <Button variant="outline" size="sm" disabled={busy} onClick={() => setTarget(null)}>
                Go back
              </Button>
              <Button
                size="sm"
                variant={chosen === 'REJECTED' || chosen === 'WITHDRAWN' ? 'danger' : 'primary'}
                disabled={busy}
                onClick={() => submit('status', { status: chosen, remarks })}
              >
                {busy ? 'Saving…' : `Confirm: ${ACTION[chosen].toLowerCase()}`}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2.5">
            {r.nextStatuses.map((s, i) => (
              <Button
                key={s}
                size="sm"
                variant={i === 0 ? 'primary' : s === 'REJECTED' ? 'danger' : 'outline'}
                disabled={busy}
                onClick={() => {
                  act.reset();
                  setErrors({});
                  setRemarks('');
                  setTarget(s);
                }}
              >
                {ACTION[s]}
              </Button>
            ))}
          </div>
        )}
      </div>

      {r.canLinkRequisition ? (
        <div className="flex flex-col gap-3 border-t border-subtle pt-5">
          {r.linkedRequisition ? (
            <p className="text-sm">
              Linked to <strong>{r.linkedRequisition.name}</strong>
            </p>
          ) : null}
          <Field
            label={r.linkedRequisition ? 'Change the link' : 'Link to a requisition'}
            error={errors['requisitionId']}
            hint="Approved requisitions that are still recruiting. The referrer does not see this."
          >
            {(id, d, invalid) => (
              <Select
                id={id}
                aria-describedby={d}
                aria-invalid={invalid}
                value={requisitionId}
                onChange={(e) => setRequisitionId(e.target.value)}
              >
                <option value="">Choose…</option>
                {requisitions.data
                  ?.filter((q) => q.id !== r.linkedRequisition?.id)
                  .map((q) => (
                    <option key={q.id} value={q.id}>
                      {q.name}
                    </option>
                  ))}
              </Select>
            )}
          </Field>
          {requisitions.isError ? (
            <Alert tone="danger">
              Could not load the requisitions. {requisitions.error.message}
            </Alert>
          ) : null}
          <div className="flex flex-wrap gap-2.5">
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => submit('link-requisition', { requisitionId })}
            >
              {r.linkedRequisition ? 'Change link' : 'Link'}
            </Button>
            {r.linkedRequisition ? (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => submit('link-requisition', { requisitionId: null })}
              >
                Remove link
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="flex flex-col gap-3 border-t border-subtle pt-5">
        <Field
          label="Internal note"
          error={errors['note']}
          hint="Only HR sees notes. They are kept in the history and cannot be changed."
        >
          {(id, d, invalid) => (
            <Textarea
              id={id}
              rows={2}
              maxLength={2000}
              aria-describedby={d}
              aria-invalid={invalid}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          )}
        </Field>
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          disabled={busy}
          onClick={() => submit('notes', { note })}
        >
          Add note
        </Button>
      </div>
    </Card>
  );
}
