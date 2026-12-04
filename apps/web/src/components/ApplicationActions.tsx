/**
 * Recording the steps of one application (C2): screening, interviews (result,
 * reschedule, cancel), follow-ups, the next decision and joining. Shows only what the
 * server says is possible now; every step is checked here first with the same rules.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  DECISIONS_WITH_REASON,
  decisionSchema,
  followUpSchema,
  interviewCreateSchema,
  interviewUpdateSchema,
  joiningSchema,
  screeningSchema,
  type ApplicationOptions,
  type CandidateApplication,
  type CandidateDetail,
} from '@hr/shared';
import { api, ApiError } from '../lib/api';
import { FINAL_DECISION_LABEL } from '../lib/format';
import { Button } from './ui/button';
import { Alert } from './ui/display';
import { Field, Input, Select, Textarea } from './ui/form-controls';

type Mode =
  | { kind: 'screening' | 'interview' | 'followUp' | 'decision' | 'joining' }
  | { kind: 'result' | 'reschedule' | 'cancel'; interviewId: string; round: number };

const today = () => new Date().toLocaleDateString('en-CA');
/** "2026-12-04T10:30" (the browser's clock) → an ISO moment. */
const moment = (local: string) => (local ? new Date(local).toISOString() : '');
const nowLocal = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

export function useApplicationOptions(enabled = true) {
  return useQuery({
    queryKey: ['application-options'],
    queryFn: () => api<ApplicationOptions>('/applications/options'),
    enabled,
  });
}

export function ApplicationActions({
  application: a,
  candidateId,
}: {
  application: CandidateApplication;
  candidateId: string;
}) {
  const queryClient = useQueryClient();
  const options = useApplicationOptions();
  const [mode, setMode] = useState<Mode | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (key: string) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  const act = useMutation({
    mutationFn: ({
      path,
      method,
      body,
    }: {
      path: string;
      method: 'POST' | 'PATCH';
      body: object;
    }) => api<CandidateDetail>(`/applications/${a.id}/${path}`, { method, body }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(['candidates', 'one', candidateId], updated);
      setMode(null);
      setForm({});
      await queryClient.invalidateQueries({ queryKey: ['candidates'], exact: false });
    },
    onError: async (err) => {
      if (!(err instanceof ApiError)) return;
      setErrors(Object.fromEntries(err.details.map((d) => [d.path, d.message])));
      if (err.status === 409) {
        await queryClient.invalidateQueries({ queryKey: ['candidates', 'one', candidateId] });
      }
    },
  });

  function open(next: Mode, defaults: Record<string, string> = {}) {
    act.reset();
    setErrors({});
    setForm(defaults);
    setMode(next);
  }

  function submit() {
    if (!mode) return;
    act.reset();
    const v = { version: a.version };
    const opt = (key: string) => form[key] || undefined;
    let schema: {
      safeParse: (x: unknown) => {
        success: boolean;
        error?: { issues: { path: PropertyKey[]; message: string }[] };
      };
    };
    let body: object;
    let path: string;
    let method: 'POST' | 'PATCH' = 'POST';
    switch (mode.kind) {
      case 'screening':
        schema = screeningSchema;
        body = { ...v, status: form.status, screenedOn: form.screenedOn, remarks: opt('remarks') };
        path = 'screening';
        break;
      case 'interview':
        schema = interviewCreateSchema;
        body = {
          ...v,
          scheduledAt: moment(form.scheduledAt ?? ''),
          interviewTypeId: opt('interviewTypeId'),
          ...(form.outside === 'yes'
            ? {
                externalInterviewerName: opt('externalInterviewerName'),
                externalInterviewerEmail: opt('externalInterviewerEmail'),
              }
            : { interviewerId: opt('interviewerId') }),
          remarks: opt('remarks'),
        };
        path = 'interviews';
        break;
      case 'followUp':
        schema = followUpSchema;
        body = {
          ...v,
          contactedAt: moment(form.contactedAt ?? ''),
          contactMethodId: opt('contactMethodId'),
          outcome: opt('outcome'),
          nextFollowUpOn: opt('nextFollowUpOn'),
          remarks: opt('remarks'),
        };
        path = 'follow-ups';
        break;
      case 'decision':
        schema = decisionSchema;
        body = { ...v, decision: form.decision, remarks: opt('remarks') };
        path = 'decision';
        break;
      case 'joining':
        schema = joiningSchema;
        body =
          form.status === 'NOT_JOINED'
            ? {
                ...v,
                status: 'NOT_JOINED',
                nonJoiningReasonId: opt('nonJoiningReasonId'),
                remarks: form.remarks ?? '',
              }
            : { ...v, status: 'JOINED', joiningDate: form.joiningDate, remarks: opt('remarks') };
        path = 'joining';
        break;
      default:
        schema = interviewUpdateSchema;
        method = 'PATCH';
        path = `interviews/${mode.interviewId}`;
        body =
          mode.kind === 'result'
            ? { ...v, action: 'RESULT', result: form.result, remarks: opt('remarks') }
            : mode.kind === 'reschedule'
              ? {
                  ...v,
                  action: 'RESCHEDULE',
                  scheduledAt: moment(form.scheduledAt ?? ''),
                  remarks: opt('remarks'),
                }
              : { ...v, action: 'CANCEL', remarks: opt('remarks') };
    }
    const check = schema.safeParse(body);
    if (!check.success) {
      setErrors(
        Object.fromEntries(
          (check.error?.issues ?? []).map((i) => [i.path.map(String).join('.'), i.message]),
        ),
      );
      return;
    }
    setErrors({});
    act.mutate({ path, method, body });
  }

  if (!a.canRecord) return null;
  const o = options.data;
  const choose = (
    key: string,
    label: string,
    items: { id: string; name: string }[] | undefined,
    required = false,
  ) => (
    <Field label={label} required={required} error={errors[key]}>
      {(id, d, invalid) => (
        <Select
          id={id}
          aria-describedby={d}
          aria-invalid={invalid}
          value={form[key] ?? ''}
          onChange={(e) => set(key)(e.target.value)}
        >
          <option value="">Choose…</option>
          {items?.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
  const input = (
    key: string,
    label: string,
    type = 'text',
    required = false,
    extra: object = {},
  ) => (
    <Field label={label} required={required} error={errors[key]}>
      {(id, d, invalid) => (
        <Input
          id={id}
          type={type}
          aria-describedby={d}
          aria-invalid={invalid}
          value={form[key] ?? ''}
          onChange={(e) => set(key)(e.target.value)}
          {...extra}
        />
      )}
    </Field>
  );
  const remarks = (label = 'Remarks (HR only)', required = false) => (
    <Field label={label} required={required} error={errors['remarks']}>
      {(id, d, invalid) => (
        <Textarea
          id={id}
          rows={2}
          maxLength={2000}
          aria-describedby={d}
          aria-invalid={invalid}
          value={form['remarks'] ?? ''}
          onChange={(e) => set('remarks')(e.target.value)}
        />
      )}
    </Field>
  );
  const openInterviews = a.interviews.filter(
    (i) => i.status === 'SCHEDULED' || i.status === 'RESCHEDULED',
  );

  return (
    <div className="flex flex-col gap-3 border-t border-border pt-4">
      <div
        role="group"
        aria-label={`Record for ${a.jobRole ?? 'this application'}`}
        className="flex flex-wrap gap-2"
      >
        <Button
          size="sm"
          variant="outline"
          disabled={act.isPending}
          onClick={() => open({ kind: 'screening' }, { screenedOn: today() })}
        >
          Screening
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={act.isPending}
          onClick={() => open({ kind: 'interview' })}
        >
          Schedule interview
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={act.isPending}
          onClick={() => open({ kind: 'followUp' }, { contactedAt: nowLocal() })}
        >
          Follow-up
        </Button>
        {a.nextDecisions.length > 0 ? (
          <Button
            size="sm"
            variant="outline"
            disabled={act.isPending}
            onClick={() => open({ kind: 'decision' })}
          >
            Decision
          </Button>
        ) : null}
        {a.canRecordJoining ? (
          <Button
            size="sm"
            variant="outline"
            disabled={act.isPending}
            onClick={() => open({ kind: 'joining' }, { status: 'JOINED', joiningDate: today() })}
          >
            Joining
          </Button>
        ) : null}
      </div>
      {openInterviews.map((i) => (
        <div
          key={i.id}
          role="group"
          aria-label={`Round ${i.round}`}
          className="flex flex-wrap items-center gap-2 text-sm"
        >
          <span className="mr-1 font-medium">Round {i.round}:</span>
          <Button
            size="sm"
            variant="outline"
            disabled={act.isPending}
            onClick={() => open({ kind: 'result', interviewId: i.id, round: i.round })}
          >
            Result
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={act.isPending}
            onClick={() => open({ kind: 'reschedule', interviewId: i.id, round: i.round })}
          >
            Reschedule
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={act.isPending}
            onClick={() => open({ kind: 'cancel', interviewId: i.id, round: i.round })}
          >
            Cancel
          </Button>
        </div>
      ))}

      {mode ? (
        <form
          aria-label={TITLE[mode.kind]}
          className="flex flex-col gap-3 rounded-lg border border-border bg-subtle/40 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          noValidate
        >
          <h4 className="font-semibold">
            {TITLE[mode.kind]}
            {'round' in mode ? `: round ${mode.round}` : ''}
          </h4>
          {mode.kind === 'screening' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {choose(
                'status',
                'Result',
                [
                  { id: 'SELECTED', name: 'Selected' },
                  { id: 'REJECTED', name: 'Rejected' },
                  { id: 'ON_HOLD', name: 'On hold' },
                  { id: 'PENDING', name: 'Pending' },
                ],
                true,
              )}
              {input('screenedOn', 'Screened on', 'date', true, { max: today() })}
            </div>
          ) : null}
          {mode.kind === 'interview' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {input('scheduledAt', 'Date and time', 'datetime-local', true)}
              {choose('interviewTypeId', 'Type', o?.interviewTypes)}
              <Field label="Who interviews">
                {(id) => (
                  <Select
                    id={id}
                    value={form.outside ?? 'no'}
                    onChange={(e) => set('outside')(e.target.value)}
                  >
                    <option value="no">Someone in the company</option>
                    <option value="yes">Someone outside the company</option>
                  </Select>
                )}
              </Field>
              {form.outside === 'yes' ? (
                <>
                  {input('externalInterviewerName', 'Interviewer’s name', 'text', true)}
                  {input('externalInterviewerEmail', 'Interviewer’s email', 'email')}
                </>
              ) : (
                choose('interviewerId', 'Interviewer', o?.interviewers, true)
              )}
            </div>
          ) : null}
          {mode.kind === 'followUp' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {input('contactedAt', 'Contacted at', 'datetime-local', true)}
              {choose('contactMethodId', 'How', o?.contactMethods)}
              {input('outcome', 'Outcome', 'text', false, { maxLength: 200 })}
              {input('nextFollowUpOn', 'Next follow-up on', 'date')}
            </div>
          ) : null}
          {mode.kind === 'decision'
            ? choose(
                'decision',
                'Decision',
                a.nextDecisions.map((d) => ({ id: d, name: FINAL_DECISION_LABEL[d] })),
                true,
              )
            : null}
          {mode.kind === 'joining' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Did the candidate join?" required>
                {(id) => (
                  <Select
                    id={id}
                    value={form.status ?? 'JOINED'}
                    onChange={(e) => set('status')(e.target.value)}
                  >
                    <option value="JOINED">Joined</option>
                    <option value="NOT_JOINED">Did not join</option>
                  </Select>
                )}
              </Field>
              {form.status === 'NOT_JOINED'
                ? choose('nonJoiningReasonId', 'Reason', o?.nonJoiningReasons, true)
                : input('joiningDate', 'Joining date', 'date', true, { max: today() })}
            </div>
          ) : null}
          {mode.kind === 'result'
            ? choose(
                'result',
                'Result',
                [
                  { id: 'SELECTED', name: 'Selected' },
                  { id: 'REJECTED', name: 'Rejected' },
                  { id: 'ON_HOLD', name: 'On hold' },
                ],
                true,
              )
            : null}
          {mode.kind === 'reschedule'
            ? input('scheduledAt', 'New date and time', 'datetime-local', true)
            : null}
          {mode.kind === 'joining' && form.status === 'JOINED' ? (
            <p className="text-sm text-muted">This fills one position of the requisition.</p>
          ) : null}
          {remarks(
            mode.kind === 'result' ? 'Feedback (HR only)' : 'Remarks (HR only)',
            (mode.kind === 'decision' && DECISIONS_WITH_REASON.includes(form.decision as never)) ||
              (mode.kind === 'joining' && form.status === 'NOT_JOINED'),
          )}
          {act.isError && !Object.keys(errors).length ? (
            <Alert tone="danger">{act.error.message}</Alert>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={act.isPending}>
              {act.isPending
                ? 'Saving…'
                : mode.kind === 'cancel'
                  ? 'Cancel this interview'
                  : 'Save'}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setMode(null)}>
              Close
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}

const TITLE: Record<Mode['kind'], string> = {
  screening: 'Record screening',
  interview: 'Schedule an interview',
  followUp: 'Record a follow-up',
  decision: 'Record a decision',
  joining: 'Record joining',
  result: 'Interview result',
  reschedule: 'Reschedule the interview',
  cancel: 'Cancel the interview',
};
