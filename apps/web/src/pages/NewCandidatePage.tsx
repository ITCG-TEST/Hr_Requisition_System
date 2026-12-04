/**
 * Add a candidate by hand (C2), optionally straight onto a requisition that is
 * recruiting. Same phone or email: the server warns, and HR either opens the existing
 * candidate (search) or confirms that this is a different person.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  candidateCreateSchema,
  type CandidateDetail,
  type CandidateFilterOptions,
} from '@hr/shared';
import { useAuth } from '../auth/AuthProvider';
import { useApplicationOptions } from '../components/ApplicationActions';
import { Button } from '../components/ui/button';
import { Alert, Card } from '../components/ui/display';
import { Field, Input, Select, Textarea } from '../components/ui/form-controls';
import { api, ApiError } from '../lib/api';

const today = () => new Date().toLocaleDateString('en-CA');
const NUMBERS = ['totalExperienceYears', 'currentSalary', 'expectedSalary', 'noticePeriodDays'];

export function NewCandidatePage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const seesSalary = can('candidate.view_confidential');
  const options = useApplicationOptions();
  const lists = useQuery({
    queryKey: ['candidates', 'options'],
    queryFn: () => api<CandidateFilterOptions>('/candidates/options'),
  });
  const [form, setForm] = useState<Record<string, string>>({ receivedDate: today() });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [duplicate, setDuplicate] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const set = (key: string) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  const body = () => {
    const out: Record<string, unknown> = { confirmNewPerson: confirmed };
    for (const [k, v] of Object.entries(form)) {
      if (v === '') continue;
      out[k] = NUMBERS.includes(k) ? Number(v) : v;
    }
    return out;
  };
  const save = useMutation({
    mutationFn: (input: object) =>
      api<CandidateDetail>('/candidates', { method: 'POST', body: input }),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: ['candidates'] });
      void navigate(`/candidates/${created.id}`);
    },
    onError: (err) => {
      if (!(err instanceof ApiError)) return;
      if (err.code === 'DUPLICATE_WARNING') setDuplicate(err.message);
      setErrors(Object.fromEntries(err.details.map((d) => [d.path, d.message])));
    },
  });

  function submit() {
    save.reset();
    const input = body();
    const check = candidateCreateSchema.safeParse(input);
    // Shown with the other problems (the schema checks it only once the rest is right).
    const contact: Record<string, string> =
      !input.phone && !input.email ? { phone: 'Give a phone number or an email' } : {};
    if (!check.success || Object.keys(contact).length) {
      setErrors({
        ...contact,
        ...Object.fromEntries(
          (check.error?.issues ?? []).map((i) => [i.path.join('.'), i.message]),
        ),
      });
      return;
    }
    setErrors({});
    save.mutate(input);
  }

  const text = (key: string, label: string, extra: object = {}, required = false) => (
    <Field label={label} required={required} error={errors[key]}>
      {(id, d, invalid) => (
        <Input
          id={id}
          aria-describedby={d}
          aria-invalid={invalid}
          value={form[key] ?? ''}
          onChange={(e) => {
            set(key)(e.target.value);
            if (key === 'phone' || key === 'email') {
              setDuplicate(null);
              setConfirmed(false);
            }
          }}
          {...extra}
        />
      )}
    </Field>
  );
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
          <option value="">{required ? 'Choose…' : 'None'}</option>
          {items?.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <Link to="/candidates" className="text-sm text-primary underline-offset-4 hover:underline">
        Back to recruitment data
      </Link>
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] font-bold">Add a candidate</h1>
        <p className="text-[15px] text-muted">
          Someone who applied directly, or whom HR found. Referrals and old data are added from
          their own pages.
        </p>
      </header>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="flex flex-col gap-6"
      >
        <Card className="grid gap-4 p-6 sm:grid-cols-2">
          <h2 className="text-lg font-semibold sm:col-span-2">The person</h2>
          {text('fullName', 'Full name', { maxLength: 150, autoComplete: 'off' }, true)}
          {text('phone', 'Phone', { inputMode: 'tel', maxLength: 30 })}
          {text('email', 'Email', { type: 'email', maxLength: 254 })}
          {text('currentLocation', 'Location', { maxLength: 150 })}
          {text('currentCompany', 'Current company', { maxLength: 150 })}
          {text('currentDesignation', 'Current designation', { maxLength: 150 })}
          {text('qualification', 'Qualification', { maxLength: 150 })}
          {choose(
            'domainId',
            'Domain',
            lists.data?.domains.filter((d) => !d.hidden),
          )}
          {text('totalExperienceYears', 'Experience (years)', {
            type: 'number',
            min: 0,
            max: 60,
            step: 0.5,
          })}
          {text('noticePeriodDays', 'Notice period (days)', { type: 'number', min: 0, max: 365 })}
          {text('linkedinUrl', 'LinkedIn', { type: 'url', maxLength: 300 })}
          <div className="sm:col-span-2">
            <Field label="Reason for job change" error={errors['reasonForJobChange']}>
              {(id) => (
                <Textarea
                  id={id}
                  rows={2}
                  maxLength={2000}
                  value={form.reasonForJobChange ?? ''}
                  onChange={(e) => set('reasonForJobChange')(e.target.value)}
                />
              )}
            </Field>
          </div>
        </Card>

        {seesSalary ? (
          <Card className="grid gap-4 p-6 sm:grid-cols-3">
            <h2 className="text-lg font-semibold sm:col-span-3">Salary (HR only)</h2>
            {text('currentSalary', 'Current', { type: 'number', min: 0 })}
            {text('expectedSalary', 'Expected', { type: 'number', min: 0 })}
            <Field label="Per" error={errors['salaryPeriod']}>
              {(id, d, invalid) => (
                <Select
                  id={id}
                  aria-describedby={d}
                  aria-invalid={invalid}
                  value={form.salaryPeriod ?? ''}
                  onChange={(e) => set('salaryPeriod')(e.target.value)}
                >
                  <option value="">Choose…</option>
                  <option value="MONTH">Month</option>
                  <option value="YEAR">Year</option>
                </Select>
              )}
            </Field>
          </Card>
        ) : null}

        <Card className="grid gap-4 p-6 sm:grid-cols-2">
          <h2 className="text-lg font-semibold sm:col-span-2">Where they came from</h2>
          {choose('sourceId', 'Source', options.data?.sources, true)}
          {text('receivedDate', 'Received on', { type: 'date', max: today() }, true)}
          <div className="sm:col-span-2">
            {choose('requisitionId', 'Add to a requisition now', options.data?.requisitions)}
          </div>
        </Card>

        {duplicate ? (
          <Alert tone="warning" title="This may be someone already known">
            <p>{duplicate}</p>
            <label className="mt-3 flex items-center gap-2 font-medium">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              This is a different person
            </label>
            <Link
              to={`/candidates?search=${encodeURIComponent(form.phone || form.email || '')}`}
              className="mt-2 inline-block text-sm text-primary-ink underline underline-offset-4"
            >
              Find the existing candidate
            </Link>
          </Alert>
        ) : null}
        {save.isError && !duplicate && !Object.keys(errors).length ? (
          <Alert tone="danger">{save.error.message}</Alert>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={save.isPending || (Boolean(duplicate) && !confirmed)}>
            {save.isPending ? 'Saving…' : 'Add candidate'}
          </Button>
          <Link to="/candidates" className="self-center text-sm underline underline-offset-4">
            Cancel
          </Link>
        </div>
      </form>
    </div>
  );
}
