/**
 * Settings → Company settings (A3): time zone, currencies, uploads, imports, referrals,
 * reminders. Only what changed is sent, each with the version the admin saw.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { UPLOAD_TYPES, type SettingKey, type SettingsView } from '@hr/shared';
import { Button } from '../components/ui/button';
import { Alert, Card, Spinner } from '../components/ui/display';
import { Field, Input, Select, Textarea } from '../components/ui/form-controls';
import { api, ApiError } from '../lib/api';
import { formatDateTime } from '../lib/format';

const INDIA = 'Asia/Kolkata';
/** Browsers name a few zones by their old names (India: Asia/Calcutta). */
const OLD_NAMES: Record<string, string> = {
  'Asia/Calcutta': INDIA,
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Asia/Rangoon': 'Asia/Yangon',
};
/** India first, then every other zone A–Z; the saved one is always in the list. */
export function timeZones(current: string): string[] {
  let all: string[];
  try {
    all = (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf(
      'timeZone',
    );
  } catch {
    all = ['Asia/Dubai', 'Europe/London', 'America/New_York', 'UTC'];
  }
  const rest = [...new Set([...all.map((z) => OLD_NAMES[z] ?? z), current].filter(Boolean))]
    .filter((z) => z !== INDIA)
    .sort();
  return [INDIA, ...rest];
}
const zoneLabel = (z: string) => (z === INDIA ? 'Asia/Kolkata (India, IST)' : z);

export function AdminSettingsPage() {
  // Kept here: the form starts again with the saved values.
  const [saved, setSaved] = useState(false);
  const query = useQuery({
    queryKey: ['admin-settings'],
    queryFn: () => api<SettingsView>('/admin/settings'),
  });
  if (query.isPending) return <Spinner />;
  if (query.isError)
    return <Alert tone="danger">Could not load the settings. {query.error.message}</Alert>;
  // New values from the server start the form again.
  return (
    <SettingsForm
      key={query.data.items.map((i) => i.updatedAt).join()}
      view={query.data}
      saved={saved}
      onSaved={setSaved}
    />
  );
}

function SettingsForm({
  view,
  saved,
  onSaved,
}: {
  view: SettingsView;
  saved: boolean;
  onSaved: (saved: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const initial = Object.fromEntries(view.items.map((i) => [i.key, i.value])) as Record<
    SettingKey,
    unknown
  >;
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (key: SettingKey) => (value: unknown) => {
    onSaved(false);
    setValues((v) => ({ ...v, [key]: value }));
  };
  const changed = view.items.filter(
    (i) => JSON.stringify(values[i.key]) !== JSON.stringify(initial[i.key]),
  );

  const save = useMutation({
    mutationFn: () =>
      api<SettingsView>('/admin/settings', {
        method: 'PATCH',
        body: {
          changes: changed.map((i) => ({
            key: i.key,
            value: values[i.key],
            seenUpdatedAt: i.updatedAt,
          })),
        },
      }),
    onSuccess: async (data) => {
      setErrors({});
      onSaved(true);
      queryClient.setQueryData(['admin-settings'], data);
      await queryClient.invalidateQueries({ queryKey: ['admin-settings'] });
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setErrors(Object.fromEntries(err.details.map((d) => [d.path, d.message])));
      }
    },
  });

  const who = (key: SettingKey) => {
    const i = view.items.find((x) => x.key === key)!;
    return i.updatedBy && i.updatedAt
      ? `Last changed by ${i.updatedBy}, ${formatDateTime(i.updatedAt)}`
      : undefined;
  };
  const number = (key: SettingKey, label: string, extra: object = {}) => (
    <Field label={label} hint={who(key)} error={errors[key]}>
      {(id, d, invalid) => (
        <Input
          id={id}
          type="number"
          aria-describedby={d}
          aria-invalid={invalid}
          value={String(values[key] ?? '')}
          onChange={(e) => set(key)(e.target.value === '' ? null : Number(e.target.value))}
          {...extra}
        />
      )}
    </Field>
  );
  const allowed = Array.isArray(values.allowed_currencies)
    ? (values.allowed_currencies as string[])
    : [];
  const types = Array.isArray(values.allowed_upload_types)
    ? (values.allowed_upload_types as string[])
    : [];

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] font-bold">Company settings</h1>
        <p className="text-[15px] text-muted">
          How the system works for everyone. Each change is recorded.
        </p>
      </header>
      <form
        noValidate
        className="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Card className="grid gap-4 p-6 sm:grid-cols-2">
          <h2 className="text-lg font-semibold sm:col-span-2">Time and money</h2>
          <Field
            label="Company time zone"
            hint={who('default_time_zone')}
            error={errors.default_time_zone}
          >
            {(id, d, invalid) => (
              <Select
                id={id}
                aria-describedby={d}
                aria-invalid={invalid}
                value={String(values.default_time_zone ?? '')}
                onChange={(e) => set('default_time_zone')(e.target.value)}
              >
                {timeZones(String(values.default_time_zone ?? '')).map((tz) => (
                  <option key={tz} value={tz}>
                    {zoneLabel(tz)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field
            label="Allowed currencies"
            hint="Three-letter codes, separated by commas, e.g. INR, USD"
            error={errors.allowed_currencies}
          >
            {(id, d, invalid) => (
              <Input
                id={id}
                aria-describedby={d}
                aria-invalid={invalid}
                value={allowed.join(', ')}
                onChange={(e) =>
                  set('allowed_currencies')(
                    e.target.value
                      .split(',')
                      .map((c) => c.trim().toUpperCase())
                      .filter(Boolean),
                  )
                }
              />
            )}
          </Field>
          <Field
            label="Default currency"
            hint={who('default_currency')}
            error={errors.default_currency}
          >
            {(id, d, invalid) => (
              <Select
                id={id}
                aria-describedby={d}
                aria-invalid={invalid}
                value={String(values.default_currency ?? '')}
                onChange={(e) => set('default_currency')(e.target.value)}
              >
                {[...new Set([String(values.default_currency ?? ''), ...allowed])]
                  .filter(Boolean)
                  .map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
              </Select>
            )}
          </Field>
        </Card>

        <Card className="grid gap-4 p-6 sm:grid-cols-2">
          <h2 className="text-lg font-semibold sm:col-span-2">Files</h2>
          {number('max_upload_mb', 'Largest resume or attachment (MB)', { min: 1, max: 25 })}
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-semibold">Resumes may be</legend>
            {Object.entries(UPLOAD_TYPES).map(([type, label]) => (
              <label key={type} className="flex items-center gap-2 text-[15px]">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={types.includes(type)}
                  onChange={(e) =>
                    set('allowed_upload_types')(
                      e.target.checked ? [...types, type] : types.filter((t) => t !== type),
                    )
                  }
                />
                {label}
              </label>
            ))}
            {errors.allowed_upload_types ? (
              <p className="text-[13px] font-medium text-danger-ink">
                {errors.allowed_upload_types}
              </p>
            ) : null}
          </fieldset>
          {number('import.max_upload_mb', 'Largest old-data file to import (MB)', {
            min: 1,
            max: 25,
          })}
          {number('import.max_rows', 'Most rows in one import', {
            min: 100,
            max: 20000,
            step: 100,
          })}
        </Card>

        <Card className="flex flex-col gap-4 p-6">
          <h2 className="text-lg font-semibold">Employee referrals</h2>
          <label className="flex items-center gap-2 text-[15px]">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={values['referral.enabled'] === true}
              onChange={(e) => set('referral.enabled')(e.target.checked)}
            />
            Employees may refer people
          </label>
          <Field
            label="Consent wording"
            hint={`Shown on every referral (now ${view.consentVersion ?? 'no version'}). A new wording gets a new version; earlier referrals keep the wording they were given with.`}
            error={errors['referral.consent_text']}
          >
            {(id, d, invalid) => (
              <Textarea
                id={id}
                rows={4}
                maxLength={2000}
                aria-describedby={d}
                aria-invalid={invalid}
                value={String(values['referral.consent_text'] ?? '')}
                onChange={(e) => set('referral.consent_text')(e.target.value)}
              />
            )}
          </Field>
        </Card>

        <Card className="grid gap-4 p-6 sm:grid-cols-2">
          <h2 className="text-lg font-semibold sm:col-span-2">Reminders</h2>
          {number('approval_reminder_hours', 'Remind a manager after (hours)', {
            min: 1,
            max: 720,
          })}
          {number('verification_reminder_hours', 'Remind HR about rows to verify after (hours)', {
            min: 1,
            max: 720,
          })}
          <p className="text-[13px] text-muted sm:col-span-2">
            Used once reminder emails are switched on (a later step).
          </p>
        </Card>

        {save.isError && !Object.keys(errors).length ? (
          <Alert tone="danger">{save.error.message}</Alert>
        ) : null}
        {saved ? <Alert tone="info">Saved.</Alert> : null}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={save.isPending || changed.length === 0}>
            {save.isPending ? 'Saving…' : 'Save changes'}
          </Button>
          <span className="text-sm text-muted">
            {changed.length
              ? `${changed.length} change${changed.length === 1 ? '' : 's'} not saved yet`
              : 'No changes'}
          </span>
        </div>
      </form>
    </div>
  );
}
