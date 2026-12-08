/**
 * Settings → Email templates (A3): every email the system sends, and one template's
 * editor with the values it can use, a preview with made-up values, on / off, and
 * "back to the standard wording". The wording is plain text (D-051); the preview shows
 * the email as it arrives, in a sealed frame (no scripts).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  templateChangeSchema,
  type TemplateDetail,
  type TemplateItem,
  type TemplatePreview,
} from '@hr/shared';
import { Button } from '../components/ui/button';
import { Alert, Badge, Card, Spinner } from '../components/ui/display';
import { Field, Input, Textarea } from '../components/ui/form-controls';
import { api, ApiError } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { NotFoundPage } from './StatusPages';

export function AdminTemplatesPage() {
  const list = useQuery({
    queryKey: ['admin-templates'],
    queryFn: () => api<TemplateItem[]>('/admin/templates'),
  });
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] font-bold">Email templates</h1>
        <p className="text-[15px] text-muted">
          The wording of every email the system sends. Open one to change it.
        </p>
      </header>
      <Card>
        {list.isPending ? (
          <div className="p-4">
            <Spinner />
          </div>
        ) : null}
        {list.isError ? (
          <div className="p-4">
            <Alert tone="danger">Could not load the templates. {list.error.message}</Alert>
          </div>
        ) : null}
        {list.data ? (
          <div className="overflow-x-auto" role="region" aria-label="Email templates" tabIndex={0}>
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-border text-[13px] text-muted">
                  {['Email', 'Subject', 'Status', 'Last change'].map((h) => (
                    <th key={h} scope="col" className="px-4 py-3 font-semibold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.data.map((t) => (
                  <tr key={t.code} className="border-b border-subtle hover:bg-subtle/60">
                    <td className="min-w-56 px-4 py-3">
                      <Link
                        to={`/admin/templates/${t.code}`}
                        className="font-semibold text-primary-ink underline-offset-4 hover:underline"
                      >
                        {t.name}
                      </Link>
                    </td>
                    <td className="min-w-56 px-4 py-3 break-words text-muted">{t.subject}</td>
                    <td className="px-4 py-3">
                      <span className="flex flex-wrap gap-1">
                        {t.isActive ? <Badge tone="success">On</Badge> : <Badge>Off</Badge>}
                        {t.edited ? <Badge tone="info">Edited</Badge> : null}
                      </span>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-muted">
                      {t.updatedBy ? `${t.updatedBy}, ${formatDateTime(t.updatedAt)}` : '–'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </Card>
    </div>
  );
}

export function AdminTemplatePage() {
  const { code } = useParams();
  const query = useQuery({
    queryKey: ['admin-templates', code],
    queryFn: () => api<TemplateDetail>(`/admin/templates/${code}`),
  });
  if (query.isPending) return <Spinner />;
  if (query.isError) {
    if (query.error instanceof ApiError && query.error.status === 404) return <NotFoundPage />;
    return <Alert tone="danger">Could not load this template. {query.error.message}</Alert>;
  }
  return <TemplateEditor key={query.data.updatedAt} template={query.data} />;
}

function TemplateEditor({ template: t }: { template: TemplateDetail }) {
  const queryClient = useQueryClient();
  const [subject, setSubject] = useState(t.subject);
  const [body, setBody] = useState(t.body);
  const [isActive, setIsActive] = useState(t.isActive);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [askReset, setAskReset] = useState(false);
  const fieldErrors = (err: Error) => {
    if (err instanceof ApiError) {
      setErrors(Object.fromEntries(err.details.map((d) => [d.path, d.message])));
    }
  };
  const done = async (saved: TemplateDetail) => {
    queryClient.setQueryData(['admin-templates', t.code], saved);
    await queryClient.invalidateQueries({ queryKey: ['admin-templates'] });
  };

  const preview = useMutation({
    mutationFn: () =>
      api<TemplatePreview>(`/admin/templates/${t.code}/preview`, {
        method: 'POST',
        body: { subject, body },
      }),
    onSuccess: () => setErrors({}),
    onError: fieldErrors,
  });
  const save = useMutation({
    mutationFn: (input: object) =>
      api<TemplateDetail>(`/admin/templates/${t.code}`, { method: 'PATCH', body: input }),
    onSuccess: done,
    onError: fieldErrors,
  });
  const reset = useMutation({
    mutationFn: () =>
      api<TemplateDetail>(`/admin/templates/${t.code}/reset`, {
        method: 'POST',
        body: { updatedAt: t.updatedAt },
      }),
    onSuccess: done,
  });

  function submit() {
    save.reset();
    const input = { subject, body, isActive, updatedAt: t.updatedAt };
    const check = templateChangeSchema.safeParse(input);
    if (!check.success) {
      const first: Record<string, string> = {};
      for (const i of check.error.issues) first[i.path.join('.')] ??= i.message;
      setErrors(first);
      return;
    }
    setErrors({});
    save.mutate(input);
  }

  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <Link
        to="/admin/templates"
        className="text-sm text-primary-ink underline-offset-4 hover:underline"
      >
        Back to email templates
      </Link>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-[28px] font-bold break-words">{t.name}</h1>
          <p className="text-[15px] text-muted">
            {t.updatedBy
              ? `Last changed by ${t.updatedBy}, ${formatDateTime(t.updatedAt)}`
              : 'Standard wording'}
          </p>
        </div>
        <span className="flex gap-1">
          {t.isActive ? <Badge tone="success">On</Badge> : <Badge>Off</Badge>}
          {t.edited ? <Badge tone="info">Edited</Badge> : null}
        </span>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Card className="flex flex-col gap-4 p-6">
            <Field label="Subject" required error={errors.subject}>
              {(id, d, invalid) => (
                <Input
                  id={id}
                  aria-describedby={d}
                  aria-invalid={invalid}
                  maxLength={300}
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                />
              )}
            </Field>
            <Field
              label="Text"
              hint="Plain text. Leave an empty line to start a new paragraph; write a link as {{portalUrl}}."
              required
              error={errors.body}
            >
              {(id, d, invalid) => (
                <Textarea
                  id={id}
                  rows={12}
                  aria-describedby={d}
                  aria-invalid={invalid}
                  className="text-[14px] leading-6"
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                />
              )}
            </Field>
            <label className="flex items-center gap-2 text-[15px]">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
              />
              Send this email (on)
            </label>
            {!isActive ? (
              <p className="text-[13px] text-muted">
                Off: this email is not sent; waiting ones are kept as “not sent”.
              </p>
            ) : null}
          </Card>
          {save.isError && !Object.keys(errors).length ? (
            <Alert tone="danger">{save.error.message}</Alert>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? 'Saving…' : 'Save'}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={preview.isPending}
              onClick={() => preview.mutate()}
            >
              Preview
            </Button>
            {t.standard && t.edited ? (
              <Button type="button" variant="ghost" onClick={() => setAskReset(true)}>
                Back to the standard wording
              </Button>
            ) : null}
          </div>
          {askReset ? (
            <Alert tone="warning" title="Put back the standard wording?">
              <p>Your changes to the subject and text are replaced.</p>
              <div className="mt-3 flex gap-2">
                <Button size="sm" disabled={reset.isPending} onClick={() => reset.mutate()}>
                  Yes, put it back
                </Button>
                <Button size="sm" variant="outline" onClick={() => setAskReset(false)}>
                  Keep my wording
                </Button>
              </div>
            </Alert>
          ) : null}
        </form>

        <div className="flex flex-col gap-4">
          <Card className="flex flex-col gap-3 p-6">
            <h2 className="text-lg font-semibold">Values this email can use</h2>
            <p className="text-[13px] text-muted">
              Write them as shown; {'{{#remarks}} … {{/remarks}}'} shows a part only when there are
              remarks.
            </p>
            <ul className="flex flex-wrap gap-1.5" aria-label="Values">
              {t.placeholders.map((p) => (
                <li key={p}>
                  <code className="rounded-md bg-primary-soft px-2 py-0.5 text-[13px] text-primary-ink">
                    {`{{${p}}}`}
                  </code>
                </li>
              ))}
            </ul>
          </Card>
          {preview.data ? (
            <Card className="flex flex-col gap-3 p-6">
              <h2 className="text-lg font-semibold">Preview (made-up values)</h2>
              <p className="text-sm">
                <span className="text-muted">Subject: </span>
                <strong className="break-words">{preview.data.subject}</strong>
              </p>
              {/* Sealed: no scripts, no forms, links do not open. */}
              <iframe
                title="Email preview"
                sandbox=""
                srcDoc={preview.data.html}
                className="h-80 w-full rounded-lg border border-border bg-white"
              />
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
