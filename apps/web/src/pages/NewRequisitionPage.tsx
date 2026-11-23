/**
 * Raise a requisition (prototype screen 3). The same form is reused to edit
 * and resubmit after the manager asks for changes (EditRequisitionPage).
 *
 * The form is checked with the SAME rules the server uses (@hr/shared), so
 * mistakes show immediately. The server still checks everything again, and
 * any problem it finds is shown next to the right field.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Controller, useForm, type FieldPath } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import {
  REQUISITION_LIMITS,
  requisitionInputSchema,
  type RequisitionDetail,
  type RequisitionFormOptions,
  type RequisitionInput,
  type RequisitionValidated,
} from '@hr/shared';
import { SkillsInput } from '../components/SkillsInput';
import { Button, buttonVariants } from '../components/ui/button';
import { Alert, Card, Spinner } from '../components/ui/display';
import { Field, Input, Select, Textarea } from '../components/ui/form-controls';
import { api, ApiError } from '../lib/api';
import { formatDate, HIRING_TYPE_LABEL, PRIORITY_LABEL } from '../lib/format';
import { cn } from '../lib/utils';

const optionalNumber = (v: unknown) =>
  v === '' || v === null || v === undefined ? null : Number(v);

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="p-6">
      <fieldset className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        <legend className="mb-4 text-base font-bold">{title}</legend>
        {children}
      </fieldset>
    </Card>
  );
}

export function NewRequisitionPage() {
  const options = useQuery({
    queryKey: ['requisition-form-options'],
    queryFn: () => api<RequisitionFormOptions>('/requisitions/form-options'),
  });

  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <header className="flex flex-col gap-1">
        <Link to="/" className="text-sm text-primary underline-offset-4 hover:underline">
          Back to dashboard
        </Link>
        <h1 className="text-[28px] font-bold">Raise a requisition</h1>
        <p className="text-[15px] text-muted">
          After you submit, it goes to your manager, then to HR. Fields marked * are required.
        </p>
      </header>
      {options.isPending ? <Spinner label="Loading the form…" /> : null}
      {options.isError ? (
        <Alert tone="danger">Could not load the form. {options.error.message}</Alert>
      ) : null}
      {options.data ? <RequisitionForm options={options.data} /> : null}
    </div>
  );
}

/** The form values for an existing requisition (edit mode). */
function valuesFrom(r: RequisitionDetail): RequisitionInput {
  return {
    jobRoleId: r.jobRoleId,
    locationId: r.location.id,
    domainId: r.domain.id,
    employmentTypeId: r.employmentType.id,
    hiringType: r.hiringType,
    priority: r.priority,
    vacancyCount: r.vacancyCount,
    minExperienceYears: r.minExperienceYears,
    maxExperienceYears: r.maxExperienceYears,
    salaryBudgetMin: r.salaryBudgetMin === null ? null : Number(r.salaryBudgetMin),
    salaryBudgetMax: r.salaryBudgetMax === null ? null : Number(r.salaryBudgetMax),
    salaryCurrency: r.salaryCurrency,
    reasonForHiring: r.reasonForHiring,
    jobDescription: r.jobDescription,
    requiredSkills: r.requiredSkills,
    remarks: r.remarks ?? '',
  };
}

export function RequisitionForm({
  options,
  existing,
}: {
  options: RequisitionFormOptions;
  /** Given = edit and resubmit this requisition; missing = raise a new one. */
  existing?: RequisitionDetail;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  // Blockers are about raising a NEW request (e.g. no manager); an existing one keeps its manager.
  const blocked = !existing && options.blockers.length > 0;
  // Edit mode: a short answer or note sent with the resubmission (e.g. the answer to HR).
  const [responseNote, setResponseNote] = useState('');
  const answeringHr = existing?.hrStatus === 'CLARIFICATION_REQUIRED';

  const form = useForm<RequisitionInput, unknown, RequisitionValidated>({
    resolver: zodResolver(requisitionInputSchema),
    mode: 'onTouched',
    defaultValues: existing
      ? valuesFrom(existing)
      : {
          jobRoleId: '',
          locationId: options.locations.length === 1 ? options.locations[0]!.id : '',
          domainId: '',
          employmentTypeId: '',
          hiringType: 'NEW_POSITION',
          priority: 'MEDIUM',
          vacancyCount: 1,
          requiredSkills: [],
          salaryCurrency: options.currencies.default,
          reasonForHiring: '',
          jobDescription: '',
          remarks: '',
        },
  });
  const { register, handleSubmit, control, setError, formState } = form;
  const errors = formState.errors;

  const submit = useMutation({
    mutationFn: (values: RequisitionValidated) =>
      existing
        ? api<RequisitionDetail>(`/requisitions/${existing.id}`, {
            method: 'PUT',
            body: {
              ...values,
              version: existing.version,
              responseNote: responseNote.trim() || undefined,
            },
          })
        : api<RequisitionDetail>('/requisitions', { method: 'POST', body: values }),
    onSuccess: async (saved) => {
      // Leave this page FIRST (and wait until we have): once the saved requisition is no longer
      // editable, the edit page would otherwise redirect on its own and lose the confirmation.
      await navigate(`/requisitions/${saved.id}`, {
        state: existing ? { justResubmitted: true } : { justSubmitted: true },
      });
      queryClient.setQueryData(['requisition', saved.id], saved);
      await queryClient.invalidateQueries({ queryKey: ['requisitions'] });
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        for (const issue of err.details) {
          setError(issue.path as FieldPath<RequisitionInput>, { message: issue.message });
        }
      }
    },
  });

  const serverError =
    submit.error instanceof ApiError && submit.error.details.length === 0
      ? submit.error.message
      : null;

  return (
    <form
      noValidate
      onSubmit={handleSubmit((values) => submit.mutate(values))}
      className="flex flex-col gap-5"
    >
      {blocked ? (
        <Alert tone="danger" title="You can’t raise a requisition yet">
          <ul className="list-disc pl-5">
            {options.blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </Alert>
      ) : null}

      <Section title="Requester (filled in for you)">
        {(
          [
            ['Requested by', options.requester.fullName],
            ['Department', options.requester.department?.name ?? 'Not set'],
            [
              'Reporting manager',
              existing?.manager.name ?? options.requester.manager?.name ?? 'Not set',
            ],
            ['Date', formatDate(existing?.requisitionDate ?? options.today)],
          ] as const
        ).map(([label, value]) => (
          <Field key={label} label={label}>
            {(id) => <Input id={id} readOnly value={value} />}
          </Field>
        ))}
      </Section>

      <Section title="Position">
        <Field label="Job role" required error={errors.jobRoleId?.message}>
          {(id, d, invalid) => (
            <Select id={id} aria-describedby={d} aria-invalid={invalid} {...register('jobRoleId')}>
              <option value="">Choose…</option>
              {options.jobRoles.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Location" required error={errors.locationId?.message}>
          {(id, d, invalid) => (
            <Select id={id} aria-describedby={d} aria-invalid={invalid} {...register('locationId')}>
              <option value="">Choose…</option>
              {options.locations.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Domain" required error={errors.domainId?.message}>
          {(id, d, invalid) => (
            <Select id={id} aria-describedby={d} aria-invalid={invalid} {...register('domainId')}>
              <option value="">Choose…</option>
              {options.domains.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Employment type" required error={errors.employmentTypeId?.message}>
          {(id, d, invalid) => (
            <Select
              id={id}
              aria-describedby={d}
              aria-invalid={invalid}
              {...register('employmentTypeId')}
            >
              <option value="">Choose…</option>
              {options.employmentTypes.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Number of vacancies" required error={errors.vacancyCount?.message}>
          {(id, d, invalid) => (
            <Input
              id={id}
              type="number"
              inputMode="numeric"
              min={1}
              max={REQUISITION_LIMITS.maxVacancies}
              aria-describedby={d}
              aria-invalid={invalid}
              {...register('vacancyCount', { valueAsNumber: true })}
            />
          )}
        </Field>

        <ChoiceGroup
          legend="Hiring type"
          name="hiringType"
          options={options.hiringTypes.map((v) => [v, HIRING_TYPE_LABEL[v]])}
          register={register('hiringType')}
        />
        <ChoiceGroup
          legend="Priority"
          name="priority"
          className="sm:col-span-2 lg:col-span-3"
          options={options.priorities.map((v) => [v, PRIORITY_LABEL[v]])}
          register={register('priority')}
        />
      </Section>

      <Section title="Experience and budget">
        <Field
          label="Minimum experience (years)"
          required
          error={errors.minExperienceYears?.message}
        >
          {(id, d, invalid) => (
            <Input
              id={id}
              type="number"
              inputMode="decimal"
              min={0}
              step={0.5}
              aria-describedby={d}
              aria-invalid={invalid}
              {...register('minExperienceYears', { valueAsNumber: true })}
            />
          )}
        </Field>
        <Field
          label="Maximum experience (years)"
          required
          error={errors.maxExperienceYears?.message}
        >
          {(id, d, invalid) => (
            <Input
              id={id}
              type="number"
              inputMode="decimal"
              min={0}
              step={0.5}
              aria-describedby={d}
              aria-invalid={invalid}
              {...register('maxExperienceYears', { valueAsNumber: true })}
            />
          )}
        </Field>
        <div className="hidden lg:block" />
        <Field
          label={`Budget from (${options.currencies.default} per year)`}
          hint="Optional"
          error={errors.salaryBudgetMin?.message}
        >
          {(id, d, invalid) => (
            <Input
              id={id}
              type="number"
              inputMode="numeric"
              min={0}
              placeholder="e.g. 800000"
              aria-describedby={d}
              aria-invalid={invalid}
              {...register('salaryBudgetMin', { setValueAs: optionalNumber })}
            />
          )}
        </Field>
        <Field
          label={`Budget to (${options.currencies.default} per year)`}
          hint="Optional"
          error={errors.salaryBudgetMax?.message}
        >
          {(id, d, invalid) => (
            <Input
              id={id}
              type="number"
              inputMode="numeric"
              min={0}
              placeholder="e.g. 1400000"
              aria-describedby={d}
              aria-invalid={invalid}
              {...register('salaryBudgetMax', { setValueAs: optionalNumber })}
            />
          )}
        </Field>
        {options.currencies.allowed.length > 1 ? (
          <Field label="Currency" error={errors.salaryCurrency?.message}>
            {(id, d) => (
              <Select id={id} aria-describedby={d} {...register('salaryCurrency')}>
                {options.currencies.allowed.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : null}
      </Section>

      <Card className="flex flex-col gap-5 p-6">
        <h2 className="text-base font-bold">Details</h2>
        <Field label="Reason for hiring" required error={errors.reasonForHiring?.message}>
          {(id, d, invalid) => (
            <Textarea
              id={id}
              rows={3}
              maxLength={REQUISITION_LIMITS.maxReasonLength}
              placeholder="Why is this position needed now?"
              aria-describedby={d}
              aria-invalid={invalid}
              {...register('reasonForHiring')}
            />
          )}
        </Field>
        <Field label="Job description" required error={errors.jobDescription?.message}>
          {(id, d, invalid) => (
            <Textarea
              id={id}
              rows={6}
              maxLength={REQUISITION_LIMITS.maxDescriptionLength}
              placeholder="Responsibilities and day-to-day work"
              aria-describedby={d}
              aria-invalid={invalid}
              {...register('jobDescription')}
            />
          )}
        </Field>
        <Field
          label="Required skills"
          required
          hint="Press Enter after each skill."
          error={errors.requiredSkills?.message}
        >
          {(id, d, invalid) => (
            <Controller
              control={control}
              name="requiredSkills"
              render={({ field }) => (
                <SkillsInput
                  id={id}
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  describedBy={d}
                  invalid={invalid}
                />
              )}
            />
          )}
        </Field>
        <Field
          label="Remarks"
          hint="Optional. Anything else your manager or HR should know."
          error={errors.remarks?.message}
        >
          {(id, d, invalid) => (
            <Textarea
              id={id}
              rows={2}
              maxLength={REQUISITION_LIMITS.maxRemarksLength}
              aria-describedby={d}
              aria-invalid={invalid}
              {...register('remarks')}
            />
          )}
        </Field>
      </Card>

      {existing ? (
        <Card className="p-6">
          <Field
            label={answeringHr ? 'Your answer to HR' : 'Note to your manager'}
            hint={
              answeringHr
                ? 'Answer HR’s question here. It is shown in the requisition’s activity.'
                : 'Optional. Say what you changed.'
            }
          >
            {(id, d) => (
              <Textarea
                id={id}
                rows={3}
                maxLength={REQUISITION_LIMITS.maxRemarksLength}
                aria-describedby={d}
                value={responseNote}
                onChange={(e) => setResponseNote(e.target.value)}
              />
            )}
          </Field>
        </Card>
      ) : null}

      {serverError ? <Alert tone="danger">{serverError}</Alert> : null}
      {Object.keys(errors).length > 0 && formState.isSubmitted ? (
        <Alert tone="danger">Please correct the highlighted fields.</Alert>
      ) : null}

      <div className="flex flex-wrap justify-end gap-3">
        <Link
          to={existing ? `/requisitions/${existing.id}` : '/'}
          className={buttonVariants({ variant: 'outline' })}
        >
          Cancel
        </Link>
        <Button type="submit" disabled={blocked || submit.isPending}>
          {submit.isPending
            ? 'Submitting…'
            : answeringHr
              ? 'Resubmit to HR'
              : existing
                ? 'Resubmit to manager'
                : 'Submit to manager'}
        </Button>
      </div>
    </form>
  );
}

/** Real radio buttons styled as chips: keyboard and screen-reader friendly. */
function ChoiceGroup({
  legend,
  name,
  options,
  register,
  className,
}: {
  legend: string;
  name: string;
  options: [string, string][];
  register: ReturnType<ReturnType<typeof useForm>['register']>;
  className?: string;
}) {
  return (
    <fieldset className={cn('flex flex-col gap-1.5', className)}>
      <legend className="mb-1.5 text-sm font-semibold">
        {legend}
        <span aria-hidden="true" className="text-danger-ink">
          {' '}
          *
        </span>
      </legend>
      <div className="flex flex-wrap gap-2">
        {options.map(([value, label]) => (
          <label key={value} className="cursor-pointer">
            <input type="radio" value={value} className="peer sr-only" {...register} name={name} />
            <span className="inline-flex min-h-10 items-center rounded-lg border border-border-strong bg-surface px-4 text-sm font-semibold peer-checked:border-primary peer-checked:bg-primary-soft peer-checked:text-primary-ink peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary">
              {label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
