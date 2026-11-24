/**
 * Refer a candidate (Module 3). Checked with the same rules as the server; the
 * server checks everything again, including what the resume file really is.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Controller, useForm, type FieldPath } from 'react-hook-form';
import { Link, useNavigate, useSearchParams } from 'react-router';
import {
  referralInputSchema,
  type MyReferralDetail,
  type Opportunity,
  type ReferralFormOptions,
  type ReferralInput,
} from '@hr/shared';
import type { z } from 'zod';
import { ChoiceGroup } from '../components/ChoiceGroup';
import { SkillsInput } from '../components/SkillsInput';
import { Button, buttonVariants } from '../components/ui/button';
import { Alert, Card, Spinner } from '../components/ui/display';
import { Field, Input, Select, Textarea } from '../components/ui/form-controls';
import { api, ApiError } from '../lib/api';
import { cn } from '../lib/utils';

type Valid = z.output<typeof referralInputSchema>;

export function NewReferralPage() {
  const options = useQuery({
    queryKey: ['referral-form-options'],
    queryFn: () => api<ReferralFormOptions>('/referrals/form-options'),
  });
  const vacancies = useQuery({
    queryKey: ['opportunities'],
    queryFn: () => api<Opportunity[]>('/opportunities'),
  });
  const failed = options.error ?? vacancies.error;

  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <header className="flex flex-col gap-1">
        <Link
          to="/opportunities"
          className="text-sm text-primary underline-offset-4 hover:underline"
        >
          Back to open opportunities
        </Link>
        <h1 className="text-[28px] font-bold">Refer a candidate</h1>
        <p className="text-[15px] text-muted">
          HR reviews every referral. Fields marked * are required.
        </p>
      </header>
      {failed ? <Alert tone="danger">Could not load the form. {failed.message}</Alert> : null}
      {!failed && (options.isPending || vacancies.isPending) ? (
        <Spinner label="Loading the form…" />
      ) : null}
      {options.data && !options.data.enabled ? (
        <Alert tone="warning" title="Referrals are switched off at the moment">
          Please try again later or contact HR.
        </Alert>
      ) : null}
      {options.data?.enabled && vacancies.data ? (
        <ReferralForm options={options.data} vacancies={vacancies.data} />
      ) : null}
    </div>
  );
}

function ReferralForm({
  options,
  vacancies,
}: {
  options: ReferralFormOptions;
  vacancies: Opportunity[];
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const wanted = params.get('vacancy');
  const preset = vacancies.find((v) => v.id === wanted);

  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  const form = useForm<ReferralInput, unknown, Valid>({
    resolver: zodResolver(referralInputSchema),
    mode: 'onTouched',
    defaultValues: {
      category: preset ? 'ACTIVE_VACANCY' : 'GENERAL',
      requisitionId: preset?.id ?? null,
      candidateName: '',
      phone: '',
      email: '',
      domainId: '',
      currentDesignation: '',
      preferredLocationIds: [],
      skills: [],
      remarks: '',
      consent: false as unknown as true, // must be ticked; the rules refuse false
      consentVersion: options.consentVersion,
    },
  });
  const { register, handleSubmit, control, setError, setValue, watch, formState } = form;
  const errors = formState.errors;
  const category = watch('category');

  useEffect(() => {
    if (category === 'GENERAL') setValue('requisitionId', null);
  }, [category, setValue]);

  // HR changed the wording while the form was open: show the new one and ask again.
  const shownVersion = useRef(options.consentVersion);
  useEffect(() => {
    if (shownVersion.current === options.consentVersion) return;
    shownVersion.current = options.consentVersion;
    setValue('consentVersion', options.consentVersion);
    setValue('consent', false as unknown as true);
  }, [options.consentVersion, setValue]);

  const submit = useMutation({
    mutationFn: (values: Valid & { confirmDuplicate?: boolean }) => {
      const body = new FormData();
      body.append('data', JSON.stringify(values));
      body.append('resume', file!);
      return api<MyReferralDetail>('/referrals', { method: 'POST', body });
    },
    onSuccess: async (created) => {
      await navigate(`/referrals/${created.id}`, { state: { justSubmitted: true } });
      queryClient.setQueryData(['my-referral', created.id], created);
      await queryClient.invalidateQueries({ queryKey: ['my-referrals'] });
    },
    onError: async (err) => {
      if (!(err instanceof ApiError)) return;
      for (const issue of err.details) {
        if (issue.path === 'resume') setFileError(issue.message);
        else setError(issue.path as FieldPath<ReferralInput>, { message: issue.message });
      }
      if (err.code === 'CONFLICT') {
        await queryClient.invalidateQueries({ queryKey: ['referral-form-options'] });
      }
      if (err.details.some((d) => d.path === 'requisitionId')) {
        await queryClient.invalidateQueries({ queryKey: ['opportunities'] });
      }
    },
  });
  const duplicate =
    submit.error instanceof ApiError && submit.error.code === 'DUPLICATE_WARNING'
      ? submit.error.message
      : null;
  const serverError =
    submit.error && !duplicate && !(submit.error instanceof ApiError && submit.error.details.length)
      ? submit.error.message
      : null;

  function checkFile(f: File | null) {
    if (!f) return 'Please attach the resume';
    if (!/\.(pdf|docx)$/i.test(f.name)) return 'The resume must be a PDF or Word (.docx) document';
    if (f.size === 0) return 'This file is empty';
    if (f.size > options.maxUploadMb * 1024 * 1024) return `At most ${options.maxUploadMb} MB`;
    return null;
  }
  function choose(f: File | null) {
    submit.reset();
    setFile(f);
    setFileError(f ? checkFile(f) : null);
  }

  function send(confirmDuplicate: boolean) {
    const problem = checkFile(file);
    setFileError(problem);
    return handleSubmit((values) => {
      if (problem) return;
      submit.mutate(confirmDuplicate ? { ...values, confirmDuplicate: true } : values);
    })();
  }

  const invalid = Object.keys(errors).length > 0 || fileError;
  return (
    <form
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void send(false);
      }}
    >
      {wanted && !preset ? (
        <Alert tone="warning">
          That vacancy is no longer open. You can choose another one or make a general
          recommendation.
        </Alert>
      ) : null}

      <Card className="grid gap-5 p-6 sm:grid-cols-2">
        <h2 className="text-base font-bold sm:col-span-2">Referral</h2>
        <Field label="Referred by">
          {(id) => <Input id={id} readOnly value={options.referredBy} />}
        </Field>
        <ChoiceGroup
          legend="Type"
          name="category"
          options={[
            ...(vacancies.length > 0
              ? ([['ACTIVE_VACANCY', 'For an open vacancy']] as [string, string][])
              : []),
            ['GENERAL', 'General recommendation'],
          ]}
          register={register('category')}
        />
        {category === 'ACTIVE_VACANCY' ? (
          <Field
            label="Open vacancy"
            required
            className="sm:col-span-2"
            error={errors.requisitionId?.message}
          >
            {(id, d, bad) => (
              <Select
                id={id}
                aria-describedby={d}
                aria-invalid={bad}
                {...register('requisitionId', { setValueAs: (v: string | null) => v || null })}
              >
                <option value="">Choose…</option>
                {vacancies.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.jobRole} · {v.location} ({v.openPositions} open)
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : null}
      </Card>

      <Card className="grid gap-5 p-6 sm:grid-cols-2">
        <h2 className="text-base font-bold sm:col-span-2">Candidate</h2>
        <Field label="Candidate name" required error={errors.candidateName?.message}>
          {(id, d, bad) => (
            <Input
              id={id}
              maxLength={150}
              autoComplete="off"
              aria-describedby={d}
              aria-invalid={bad}
              {...register('candidateName')}
            />
          )}
        </Field>
        <Field label="Contact number" required error={errors.phone?.message}>
          {(id, d, bad) => (
            <Input
              id={id}
              type="tel"
              maxLength={30}
              autoComplete="off"
              placeholder="e.g. 98765 43210"
              aria-describedby={d}
              aria-invalid={bad}
              {...register('phone')}
            />
          )}
        </Field>
        <Field label="Email" required error={errors.email?.message}>
          {(id, d, bad) => (
            <Input
              id={id}
              type="email"
              maxLength={254}
              autoComplete="off"
              aria-describedby={d}
              aria-invalid={bad}
              {...register('email')}
            />
          )}
        </Field>
        <Field label="Domain" required error={errors.domainId?.message}>
          {(id, d, bad) => (
            <Select id={id} aria-describedby={d} aria-invalid={bad} {...register('domainId')}>
              <option value="">Choose…</option>
              {options.domains.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field
          label="Current designation"
          hint="Leave empty for a fresher."
          error={errors.currentDesignation?.message}
        >
          {(id, d, bad) => (
            <Input
              id={id}
              maxLength={150}
              aria-describedby={d}
              aria-invalid={bad}
              {...register('currentDesignation')}
            />
          )}
        </Field>
        <Field label="Experience (years)" required error={errors.experienceYears?.message}>
          {(id, d, bad) => (
            <Input
              id={id}
              type="number"
              inputMode="decimal"
              min={0}
              step={0.5}
              aria-describedby={d}
              aria-invalid={bad}
              {...register('experienceYears', { valueAsNumber: true })}
            />
          )}
        </Field>
        <Controller
          control={control}
          name="preferredLocationIds"
          render={({ field }) => (
            <fieldset className="flex flex-col gap-1.5 sm:col-span-2">
              <legend className="mb-1.5 text-sm font-semibold">
                Preferred locations
                <span aria-hidden="true" className="text-danger-ink">
                  {' '}
                  *
                </span>
              </legend>
              <div className="flex flex-wrap gap-2">
                {options.locations.map((l) => (
                  <label
                    key={l.id}
                    className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border-strong px-4 text-sm font-semibold has-checked:border-primary has-checked:bg-primary-soft has-checked:text-primary-ink"
                  >
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      checked={field.value.includes(l.id)}
                      onBlur={field.onBlur}
                      onChange={(e) =>
                        field.onChange(
                          e.target.checked
                            ? [...field.value, l.id]
                            : field.value.filter((x) => x !== l.id),
                        )
                      }
                    />
                    {l.name}
                  </label>
                ))}
              </div>
              {errors.preferredLocationIds?.message ? (
                <p role="alert" className="text-[13px] font-medium text-danger-ink">
                  {errors.preferredLocationIds.message}
                </p>
              ) : null}
            </fieldset>
          )}
        />
        <Field
          label="Skills"
          required
          className="sm:col-span-2"
          hint="Press Enter after each skill."
          error={errors.skills?.message}
        >
          {(id, d, bad) => (
            <Controller
              control={control}
              name="skills"
              render={({ field }) => (
                <SkillsInput
                  id={id}
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  describedBy={d}
                  invalid={bad}
                />
              )}
            />
          )}
        </Field>
      </Card>

      <Card className="flex flex-col gap-5 p-6">
        <h2 className="text-base font-bold">Resume and remarks</h2>
        <Field
          label="Resume"
          required
          hint={`PDF or Word (.docx), at most ${options.maxUploadMb} MB. Only HR can open it.`}
          error={fileError ?? undefined}
        >
          {(id, d, bad) => (
            <div className="flex flex-col gap-2">
              <input
                id={id}
                type="file"
                accept=".pdf,.docx"
                aria-describedby={d}
                aria-invalid={bad}
                className="w-full rounded-lg border border-border-strong bg-surface p-2 text-sm file:mr-3 file:min-h-10 file:cursor-pointer file:rounded-md file:border-0 file:bg-primary-soft file:px-4 file:font-semibold file:text-primary-ink aria-[invalid=true]:border-danger-ink"
                onChange={(e) => choose(e.target.files?.[0] ?? null)}
              />
              {file && !fileError ? (
                <p className="text-sm text-muted">
                  Selected: <span className="font-medium text-foreground">{file.name}</span> (
                  {file.size < 1024 * 1024
                    ? `${Math.max(1, Math.round(file.size / 1024))} KB`
                    : `${(file.size / 1024 / 1024).toFixed(1)} MB`}
                  )
                </p>
              ) : null}
            </div>
          )}
        </Field>
        <Field label="Remarks" hint="Optional." error={errors.remarks?.message}>
          {(id, d, bad) => (
            <Textarea
              id={id}
              rows={3}
              maxLength={2000}
              aria-describedby={d}
              aria-invalid={bad}
              {...register('remarks')}
            />
          )}
        </Field>
        <div className="flex flex-col gap-1.5">
          <label
            className={cn(
              'flex cursor-pointer items-start gap-3 rounded-lg border p-4 text-sm leading-relaxed',
              errors.consent ? 'border-danger-ink' : 'border-border-strong',
            )}
          >
            <input
              type="checkbox"
              className="mt-0.5 size-5 shrink-0 accent-primary"
              aria-invalid={errors.consent ? true : undefined}
              aria-describedby={errors.consent ? 'consent-error' : undefined}
              {...register('consent')}
            />
            <span>{options.consentText}</span>
          </label>
          {errors.consent?.message ? (
            <p id="consent-error" className="text-[13px] font-medium text-danger-ink">
              {errors.consent.message}
            </p>
          ) : null}
        </div>
      </Card>

      {duplicate ? (
        <Alert tone="warning" title="You may have referred this person already">
          <p>{duplicate}</p>
          <div className="mt-3">
            <Button
              size="sm"
              variant="outline"
              disabled={submit.isPending}
              onClick={() => void send(true)}
            >
              Submit anyway
            </Button>
          </div>
        </Alert>
      ) : null}
      {serverError ? <Alert tone="danger">{serverError}</Alert> : null}
      {invalid && formState.isSubmitted ? (
        <Alert tone="danger">Please correct the highlighted fields.</Alert>
      ) : null}

      <div className="flex flex-wrap justify-end gap-3">
        <Link to="/opportunities" className={buttonVariants({ variant: 'outline' })}>
          Cancel
        </Link>
        <Button type="submit" disabled={submit.isPending}>
          {submit.isPending ? 'Submitting…' : 'Submit referral'}
        </Button>
      </div>
    </form>
  );
}
