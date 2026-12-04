/**
 * Recruitment data (Module 2, D8): the six tiles, every candidate with search, filters,
 * sorting and pages, and the Excel export. Filters live in the address bar, so Back and
 * shared links work. HR only (candidate.manage); the export also needs candidate.export.
 */
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import {
  CANDIDATE_ORIGINS,
  candidateQuerySchema,
  FINAL_DECISIONS,
  type CandidateFilterOptions,
  type CandidateListItem,
  type CandidateSummary,
  type Page,
} from '@hr/shared';
import { useAuth } from '../auth/AuthProvider';
import { Button, buttonVariants } from '../components/ui/button';
import { Alert, Badge, Card, Spinner } from '../components/ui/display';
import { Field, Input, Select } from '../components/ui/form-controls';
import { api, download } from '../lib/api';
import {
  CANDIDATE_ORIGIN_LABEL,
  FINAL_DECISION_LABEL,
  FINAL_DECISION_TONE,
  formatDate,
} from '../lib/format';

const PAGE_SIZE = 20;
const KEYS = [
  'search',
  'origin',
  'sourceId',
  'domainId',
  'experienceBandId',
  'finalDecision',
  'receivedFrom',
  'receivedTo',
  'sort',
  'page',
] as const;
type Changes = Partial<Record<(typeof KEYS)[number], string | number | undefined>>;

const TILES: [keyof CandidateSummary, string][] = [
  ['total', 'All candidates'],
  ['newRecords', 'New records'],
  ['imported', 'From old data'],
  ['pendingVerification', 'Waiting for verification'],
  ['verified', 'Verified'],
  ['duplicates', 'Linked as duplicates'],
];

export function CandidatesPage() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const parsed = candidateQuerySchema.safeParse(
    Object.fromEntries([...params].filter(([, value]) => value !== '')),
  );
  // A mistyped address falls back to the full list instead of an error.
  const query = parsed.success ? parsed.data : candidateQuerySchema.parse({});

  const toParams = (changes: Changes) => {
    const all: Changes = { ...query, page: 1, ...changes };
    const next = new URLSearchParams();
    for (const key of KEYS) {
      const value = all[key];
      const isDefault = (key === 'sort' && value === 'newest') || (key === 'page' && value === 1);
      if (value && !isDefault) next.set(key, String(value));
    }
    return next;
  };
  const apply = (changes: Changes) => setParams(toParams(changes));
  const apiParams = toParams({ page: query.page });
  apiParams.set('pageSize', String(PAGE_SIZE));

  const list = useQuery({
    queryKey: ['candidates', apiParams.toString()],
    queryFn: () => api<Page<CandidateListItem>>(`/candidates?${apiParams}`),
    placeholderData: keepPreviousData,
  });
  const summary = useQuery({
    queryKey: ['candidates', 'summary'],
    queryFn: () => api<CandidateSummary>('/candidates/summary'),
  });
  const options = useQuery({
    queryKey: ['candidates', 'options'],
    queryFn: () => api<CandidateFilterOptions>('/candidates/options'),
  });
  const exported = useMutation({
    mutationFn: () => {
      const all = toParams({});
      all.delete('page');
      return download(`/candidates/export?${all}`, 'candidates.xlsx');
    },
  });

  const totalPages = list.data ? Math.max(1, Math.ceil(list.data.total / PAGE_SIZE)) : 1;
  const filtered = KEYS.some((k) => k !== 'sort' && k !== 'page' && query[k]);
  const choice = (
    label: string,
    key: 'sourceId' | 'domainId' | 'experienceBandId',
    items: CandidateFilterOptions['sources'] | undefined,
  ) => (
    <Field label={label}>
      {(id) => (
        <Select id={id} value={query[key] ?? ''} onChange={(e) => apply({ [key]: e.target.value })}>
          <option value="">All</option>
          {items?.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
              {o.hidden ? ' (hidden)' : ''}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-[28px] font-bold">Recruitment data</h1>
          <p className="text-[15px] text-muted">
            Every candidate: added by HR, from referrals, and from old data once verified.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/candidates/new" className={buttonVariants({ variant: 'primary' })}>
            Add candidate
          </Link>
          {can('candidate.export') ? (
            <Button
              variant="outline"
              disabled={exported.isPending || !list.data?.total}
              onClick={() => exported.mutate()}
            >
              {exported.isPending ? 'Preparing…' : 'Export to Excel'}
            </Button>
          ) : null}
        </div>
      </header>
      {exported.isError ? (
        <Alert tone="danger">Could not export. {exported.error.message}</Alert>
      ) : null}

      <section
        aria-label="Numbers"
        className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6"
      >
        {TILES.map(([key, label]) => (
          <Card key={key} className="flex flex-col gap-1 p-4">
            <span className="text-[13px] text-muted">{label}</span>
            <span className="text-2xl font-bold tabular-nums">
              {summary.data ? summary.data[key].toLocaleString('en-IN') : '–'}
            </span>
          </Card>
        ))}
      </section>

      <Card>
        <div className="grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-4">
          <form
            role="search"
            className="flex items-end gap-2 sm:col-span-2 xl:col-span-4"
            onSubmit={(e) => {
              e.preventDefault();
              apply({ search: String(new FormData(e.currentTarget).get('search') ?? '').trim() });
            }}
          >
            <Field label="Search" className="min-w-0 flex-1">
              {(id) => (
                <Input
                  key={query.search ?? ''}
                  id={id}
                  name="search"
                  maxLength={100}
                  defaultValue={query.search ?? ''}
                  placeholder="Name, candidate ID, email, phone"
                />
              )}
            </Field>
            <Button type="submit" variant="outline">
              Search
            </Button>
          </form>
          <Field label="Came from">
            {(id) => (
              <Select
                id={id}
                value={query.origin ?? ''}
                onChange={(e) => apply({ origin: e.target.value })}
              >
                <option value="">All</option>
                {CANDIDATE_ORIGINS.map((o) => (
                  <option key={o} value={o}>
                    {CANDIDATE_ORIGIN_LABEL[o]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {choice('Source', 'sourceId', options.data?.sources)}
          {choice('Domain', 'domainId', options.data?.domains)}
          {choice('Experience', 'experienceBandId', options.data?.experienceBands)}
          <Field label="Decision">
            {(id) => (
              <Select
                id={id}
                value={query.finalDecision ?? ''}
                onChange={(e) => apply({ finalDecision: e.target.value })}
              >
                <option value="">All</option>
                {FINAL_DECISIONS.map((d) => (
                  <option key={d} value={d}>
                    {FINAL_DECISION_LABEL[d]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Received from">
            {(id) => (
              <Input
                id={id}
                type="date"
                value={query.receivedFrom ?? ''}
                max={query.receivedTo}
                onChange={(e) => apply({ receivedFrom: e.target.value })}
              />
            )}
          </Field>
          <Field label="Received until">
            {(id) => (
              <Input
                id={id}
                type="date"
                value={query.receivedTo ?? ''}
                min={query.receivedFrom}
                onChange={(e) => apply({ receivedTo: e.target.value })}
              />
            )}
          </Field>
          <Field label="Order">
            {(id) => (
              <Select id={id} value={query.sort} onChange={(e) => apply({ sort: e.target.value })}>
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="name">Name A–Z</option>
                <option value="number">Candidate ID</option>
              </Select>
            )}
          </Field>
        </div>

        {list.isPending ? (
          <div className="px-4">
            <Spinner />
          </div>
        ) : null}
        {list.isError ? (
          <div className="p-4">
            <Alert tone="danger">Could not load the candidates. {list.error.message}</Alert>
          </div>
        ) : null}
        {list.data && list.data.items.length === 0 ? (
          <div className="flex flex-col items-start gap-3 border-t border-border p-6">
            <p className="text-muted">{filtered ? 'No candidates match.' : 'No candidates yet.'}</p>
            {filtered || query.page > 1 ? (
              <Button variant="outline" size="sm" onClick={() => setParams({})}>
                Clear filters
              </Button>
            ) : null}
          </div>
        ) : null}

        {list.data && list.data.items.length > 0 ? (
          <>
            <div className="overflow-x-auto" role="region" aria-label="Candidates" tabIndex={0}>
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-y border-border text-[13px] text-muted">
                    {[
                      'Candidate',
                      'Phone · Email',
                      'Source',
                      'Experience',
                      'Received',
                      'Latest',
                    ].map((h) => (
                      <th key={h} scope="col" className="px-3 py-3 font-semibold">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((c) => (
                    <tr key={c.id} className="border-b border-subtle text-sm hover:bg-subtle/60">
                      <td className="min-w-44 px-3 py-3.5">
                        <Link
                          to={`/candidates/${c.id}`}
                          state={{ list: params.toString() }}
                          className="font-semibold break-words text-primary-ink underline-offset-4 hover:underline"
                        >
                          {c.fullName}
                        </Link>
                        <span className="block text-[13px] text-muted">
                          {c.candidateNo} · {CANDIDATE_ORIGIN_LABEL[c.origin]}
                        </span>
                      </td>
                      <td className="min-w-40 px-3 py-3.5 break-words text-muted">
                        {[c.phone, c.email].filter(Boolean).join(' · ') || '–'}
                      </td>
                      <td className="min-w-28 px-3 py-3.5">
                        {c.source}
                        {c.domain ? (
                          <span className="block text-[13px] text-muted">{c.domain}</span>
                        ) : null}
                      </td>
                      <td className="px-3 py-3.5 whitespace-nowrap">{c.experienceBand ?? '–'}</td>
                      <td className="px-3 py-3.5 whitespace-nowrap">
                        {c.receivedDate ? formatDate(c.receivedDate) : '–'}
                      </td>
                      <td className="min-w-36 px-3 py-3.5">
                        {c.latest ? (
                          <span className="flex flex-col items-start gap-1">
                            <span className="break-words">{c.latest.job}</span>
                            <Badge tone={FINAL_DECISION_TONE[c.latest.decision]}>
                              {FINAL_DECISION_LABEL[c.latest.decision]}
                            </Badge>
                          </span>
                        ) : (
                          <span className="text-muted">No application</span>
                        )}
                        {c.applications > 1 ? (
                          <span className="block text-[13px] text-muted">
                            {c.applications} applications
                          </span>
                        ) : null}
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
                {list.data.total.toLocaleString('en-IN')} candidate
                {list.data.total === 1 ? '' : 's'} · page {query.page} of {totalPages}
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
