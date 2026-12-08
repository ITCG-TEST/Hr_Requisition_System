/**
 * Settings → Audit log (A4): who did what and when, newest first. Filters live in the
 * address bar. Details are shown for the areas an admin manages; HR's records keep
 * theirs hidden (SEC-004). Read only.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import {
  AUDIT_OUTCOMES,
  auditQuerySchema,
  type AuditEntry,
  type AuditOptions,
  type Page,
} from '@hr/shared';
import { Button } from '../components/ui/button';
import { Alert, Badge, Card, Spinner } from '../components/ui/display';
import { Field, Input, Select } from '../components/ui/form-controls';
import { api } from '../lib/api';
import { formatDateTime } from '../lib/format';

const PAGE_SIZE = 50;
const KEYS = ['from', 'to', 'action', 'actor', 'outcome', 'page'] as const;
type Changes = Partial<Record<(typeof KEYS)[number], string | number | undefined>>;
const OUTCOME = {
  SUCCESS: { label: 'Done', tone: 'success' },
  DENIED: { label: 'Refused', tone: 'warning' },
  FAILED: { label: 'Failed', tone: 'danger' },
} as const;
const AREA_LABEL: Record<string, string> = {
  auth: 'Sign-in and access',
  user: 'Users',
  settings: 'Settings',
  template: 'Email templates',
  list: 'Lists',
  requisition: 'Requisitions',
  referral: 'Referrals',
  candidate: 'Candidates',
  application: 'Applications',
  interview: 'Interviews',
  import: 'Imports',
  document: 'Documents',
};
/** "user.created" → "user · created" */
const actionText = (a: string) => a.replace('.', ' · ').replaceAll('_', ' ');

export function AdminAuditPage() {
  const [params, setParams] = useSearchParams();
  const parsed = auditQuerySchema.safeParse(
    Object.fromEntries([...params].filter(([, v]) => v !== '')),
  );
  const query = parsed.success ? parsed.data : auditQuerySchema.parse({});
  const toParams = (changes: Changes) => {
    const all: Changes = { ...query, page: 1, ...changes };
    const next = new URLSearchParams();
    for (const key of KEYS) {
      const value = all[key];
      if (value && !(key === 'page' && value === 1)) next.set(key, String(value));
    }
    return next;
  };
  const apply = (changes: Changes) => setParams(toParams(changes));
  const apiParams = toParams({ page: query.page });
  apiParams.set('pageSize', String(PAGE_SIZE));

  const list = useQuery({
    queryKey: ['admin-audit', apiParams.toString()],
    queryFn: () => api<Page<AuditEntry>>(`/admin/audit?${apiParams}`),
    placeholderData: keepPreviousData,
  });
  const options = useQuery({
    queryKey: ['admin-audit', 'options'],
    queryFn: () => api<AuditOptions>('/admin/audit/options'),
  });
  const totalPages = list.data ? Math.max(1, Math.ceil(list.data.total / PAGE_SIZE)) : 1;
  const filtered = KEYS.some((k) => k !== 'page' && query[k]);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] font-bold">Audit log</h1>
        <p className="text-[15px] text-muted">
          Who did what and when, including refused attempts. Nothing here can be changed.
        </p>
      </header>

      <Card>
        <div className="grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-5">
          <Field label="From">
            {(id) => (
              <Input
                id={id}
                type="date"
                value={query.from ?? ''}
                max={query.to}
                onChange={(e) => apply({ from: e.target.value })}
              />
            )}
          </Field>
          <Field label="Until">
            {(id) => (
              <Input
                id={id}
                type="date"
                value={query.to ?? ''}
                min={query.from}
                onChange={(e) => apply({ to: e.target.value })}
              />
            )}
          </Field>
          <Field label="What">
            {(id) => (
              <Select
                id={id}
                value={query.action ?? ''}
                onChange={(e) => apply({ action: e.target.value })}
              >
                <option value="">Everything</option>
                {options.data?.areas.map((a) => (
                  <optgroup key={a.area} label={AREA_LABEL[a.area] ?? a.area}>
                    <option value={a.area}>
                      All {(AREA_LABEL[a.area] ?? a.area).toLowerCase()}
                    </option>
                    {a.actions.map((x) => (
                      <option key={x} value={x}>
                        {actionText(x)}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </Select>
            )}
          </Field>
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              apply({ actor: String(new FormData(e.currentTarget).get('actor') ?? '').trim() });
            }}
          >
            <Field label="Who" className="min-w-0 flex-1">
              {(id) => (
                <Input
                  key={query.actor ?? ''}
                  id={id}
                  name="actor"
                  maxLength={100}
                  defaultValue={query.actor ?? ''}
                  placeholder="Part of a name"
                />
              )}
            </Field>
            <Button type="submit" variant="outline">
              Find
            </Button>
          </form>
          <Field label="Result">
            {(id) => (
              <Select
                id={id}
                value={query.outcome ?? ''}
                onChange={(e) => apply({ outcome: e.target.value })}
              >
                <option value="">All</option>
                {AUDIT_OUTCOMES.map((o) => (
                  <option key={o} value={o}>
                    {OUTCOME[o].label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>

        {list.isPending ? (
          <div className="px-4 pb-4">
            <Spinner />
          </div>
        ) : null}
        {list.isError ? (
          <div className="p-4">
            <Alert tone="danger">Could not load the audit log. {list.error.message}</Alert>
          </div>
        ) : null}
        {list.data && list.data.items.length === 0 ? (
          <div className="flex flex-col items-start gap-3 border-t border-border p-6">
            <p className="text-muted">Nothing recorded matches.</p>
            {filtered ? (
              <Button variant="outline" size="sm" onClick={() => setParams({})}>
                Clear filters
              </Button>
            ) : null}
          </div>
        ) : null}
        {list.data && list.data.items.length > 0 ? (
          <>
            <div className="overflow-x-auto" role="region" aria-label="Audit entries" tabIndex={0}>
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-y border-border text-[13px] text-muted">
                    {['When', 'Who', 'What', 'Result', 'Details'].map((h) => (
                      <th key={h} scope="col" className="px-3 py-3 font-semibold">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((e) => (
                    <tr key={e.id} className="border-b border-subtle align-top hover:bg-subtle/60">
                      <td className="px-3 py-3 whitespace-nowrap">{formatDateTime(e.at)}</td>
                      <td className="min-w-32 px-3 py-3">
                        {e.actor ?? <span className="text-muted">The system</span>}
                        {e.ipAddress ? (
                          <span className="block text-[12px] text-muted">{e.ipAddress}</span>
                        ) : null}
                      </td>
                      <td className="min-w-40 px-3 py-3">
                        <span className="font-medium">{actionText(e.action)}</span>
                        <span className="block text-[12px] text-muted">
                          {e.entityType.replaceAll('_', ' ')}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <Badge tone={OUTCOME[e.outcome].tone}>{OUTCOME[e.outcome].label}</Badge>
                      </td>
                      <td className="min-w-56 px-3 py-3">
                        {e.detailsHidden ? (
                          <span className="text-muted">Hidden (HR data)</span>
                        ) : e.details ? (
                          <details>
                            <summary className="cursor-pointer text-primary-ink">Show</summary>
                            <pre className="mt-2 max-w-md overflow-x-auto rounded-lg bg-subtle p-2 text-[12px] whitespace-pre-wrap break-words">
                              {JSON.stringify(e.details, null, 2)}
                            </pre>
                          </details>
                        ) : (
                          <span className="text-muted">–</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <nav
              aria-label="Pages"
              className="flex items-center justify-between gap-3 p-4 text-sm text-muted"
            >
              <span>
                {list.data.total.toLocaleString('en-IN')} entr{list.data.total === 1 ? 'y' : 'ies'}{' '}
                · page {query.page} of {totalPages}
              </span>
              <span className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={query.page <= 1}
                  onClick={() => apply({ page: query.page - 1 })}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={query.page >= totalPages}
                  onClick={() => apply({ page: query.page + 1 })}
                >
                  Next
                </Button>
              </span>
            </nav>
          </>
        ) : null}
      </Card>
    </div>
  );
}
