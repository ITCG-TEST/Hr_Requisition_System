/**
 * HR's recruitment box on an approved requisition (Level 10): recruiter,
 * publishing for referrals, hold/resume, cancelling positions, closing.
 * Shows only what the server says is possible now (allowedActions).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  openPositions,
  recruitmentActionSchema,
  RECRUITMENT_ACTIONS,
  type NamedRef,
  type RequisitionDetail,
} from '@hr/shared';
import { api, ApiError } from '../lib/api';
import { Button } from './ui/button';
import { Alert, Badge, Card } from './ui/display';
import { Field, Input, Select, Textarea } from './ui/form-controls';

export const canManageRecruitment = (r: RequisitionDetail) =>
  r.allowedActions.some((a) => (RECRUITMENT_ACTIONS as readonly string[]).includes(a));

/** Actions that ask for a reason first. */
const FORMS = {
  HOLD: { title: 'Put recruitment on hold', confirm: 'Put on hold', reason: 'Reason' },
  CANCEL_POSITIONS: {
    title: 'Cancel positions',
    confirm: 'Cancel positions',
    reason: 'Reason',
  },
  CLOSE: {
    title: 'Close this requisition',
    confirm: 'Close requisition',
    reason: 'Closing remark',
  },
} as const;
type FormAction = keyof typeof FORMS;

export function RecruitmentPanel({ requisition: r }: { requisition: RequisitionDetail }) {
  const queryClient = useQueryClient();
  const can = (action: (typeof RECRUITMENT_ACTIONS)[number]) => r.allowedActions.includes(action);
  const open = openPositions(r);

  const [recruiterId, setRecruiterId] = useState('');
  const [form, setForm] = useState<FormAction | null>(null);
  const [reason, setReason] = useState('');
  const [count, setCount] = useState('1');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const recruiters = useQuery({
    queryKey: ['recruiters'],
    queryFn: () => api<NamedRef[]>('/requisitions/recruiters'),
    enabled: can('ASSIGN_RECRUITER'),
  });

  const act = useMutation({
    mutationFn: (body: object) =>
      api<RequisitionDetail>(`/requisitions/${r.id}/recruitment-action`, { method: 'POST', body }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(['requisition', updated.id], updated);
      setForm(null);
      setReason('');
      setCount('1');
      setRecruiterId('');
      await queryClient.invalidateQueries({ queryKey: ['requisitions'] });
    },
    onError: async (err) => {
      if (!(err instanceof ApiError)) return;
      setErrors(Object.fromEntries(err.details.map((d) => [d.path, d.message])));
      // Someone else changed it: show the latest state.
      if (err.status === 409) {
        await queryClient.invalidateQueries({ queryKey: ['requisition', r.id] });
      }
    },
  });

  function submit(input: Record<string, unknown>) {
    const check = recruitmentActionSchema.safeParse({ ...input, version: r.version });
    if (!check.success) {
      setErrors(Object.fromEntries(check.error.issues.map((i) => [i.path.join('.'), i.message])));
      return;
    }
    setErrors({});
    act.mutate(check.data);
  }

  function openForm(action: FormAction) {
    setErrors({});
    act.reset();
    setForm(action);
  }

  const busy = act.isPending;
  const generalError =
    act.error && !(act.error instanceof ApiError && act.error.details.length > 0)
      ? act.error.message
      : null;

  return (
    <Card className="flex flex-col gap-5 border-primary/40 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Recruitment</h2>
          <p className="text-sm text-muted">
            {r.vacancyCount} {r.vacancyCount === 1 ? 'position' : 'positions'} · {r.positionsFilled}{' '}
            filled · {r.positionsCancelled} cancelled ·{' '}
            <strong className="text-foreground">{open} open</strong>
          </p>
        </div>
        <Badge tone={r.isPublished ? 'success' : 'neutral'}>
          {r.isPublished ? 'Published for referrals' : 'Not published'}
        </Badge>
      </div>

      {can('ASSIGN_RECRUITER') ? (
        <div className="flex flex-wrap items-start gap-3">
          <Field
            label={
              r.recruiter ? `Change recruiter (now ${r.recruiter.name})` : 'Assign a recruiter'
            }
            error={errors['recruiterId']}
            className="min-w-60 flex-1"
            hint={
              r.recruitmentStatus === 'APPROVED_FOR_RECRUITMENT'
                ? 'Recruitment starts when a recruiter is assigned.'
                : undefined
            }
          >
            {(id, d, invalid) => (
              <Select
                id={id}
                aria-describedby={d}
                aria-invalid={invalid}
                value={recruiterId}
                onChange={(e) => setRecruiterId(e.target.value)}
              >
                <option value="">Choose…</option>
                {recruiters.data
                  ?.filter((u) => u.id !== r.recruiter?.id)
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
              </Select>
            )}
          </Field>
          <Button
            className="sm:mt-[26px]"
            variant={r.recruiter ? 'outline' : 'primary'}
            disabled={busy}
            onClick={() => submit({ action: 'ASSIGN_RECRUITER', recruiterId })}
          >
            {r.recruiter ? 'Change' : 'Assign'}
          </Button>
        </div>
      ) : null}

      {generalError ? <Alert tone="danger">{generalError}</Alert> : null}

      {form ? (
        <div className="flex flex-col gap-4 rounded-lg border border-border p-4">
          <h3 className="font-semibold">{FORMS[form].title}</h3>
          {form === 'CANCEL_POSITIONS' ? (
            <Field
              label="How many positions?"
              required
              error={errors['count']}
              hint={
                Number(count) === open
                  ? 'This cancels every open position and ends recruitment.'
                  : `${open} open. This cannot be undone.`
              }
            >
              {(id, d, invalid) => (
                <Input
                  id={id}
                  type="number"
                  min={1}
                  max={open}
                  className="max-w-32"
                  aria-describedby={d}
                  aria-invalid={invalid}
                  value={count}
                  onChange={(e) => setCount(e.target.value)}
                />
              )}
            </Field>
          ) : null}
          <Field
            label={FORMS[form].reason}
            required
            error={errors['reason']}
            hint="The requester and manager can see this."
          >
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
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setForm(null)}>
              Go back
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={busy}
              onClick={() =>
                submit({
                  action: form,
                  reason,
                  ...(form === 'CANCEL_POSITIONS'
                    ? { count: count.trim() === '' ? undefined : Number(count) }
                    : {}),
                })
              }
            >
              {busy ? 'Saving…' : FORMS[form].confirm}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2.5">
          {can('PUBLISH') ? (
            <Button size="sm" disabled={busy} onClick={() => submit({ action: 'PUBLISH' })}>
              Publish for referrals
            </Button>
          ) : null}
          {can('UNPUBLISH') ? (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => submit({ action: 'UNPUBLISH' })}
            >
              Stop publishing
            </Button>
          ) : null}
          {can('RESUME') ? (
            <Button size="sm" disabled={busy} onClick={() => submit({ action: 'RESUME' })}>
              Resume recruitment
            </Button>
          ) : null}
          {can('HOLD') ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => openForm('HOLD')}>
              Put on hold
            </Button>
          ) : null}
          {can('CANCEL_POSITIONS') ? (
            <Button
              size="sm"
              variant="danger"
              disabled={busy}
              onClick={() => openForm('CANCEL_POSITIONS')}
            >
              Cancel positions
            </Button>
          ) : null}
          {can('CLOSE') ? (
            <Button size="sm" disabled={busy} onClick={() => openForm('CLOSE')}>
              Close requisition
            </Button>
          ) : null}
        </div>
      )}
    </Card>
  );
}
