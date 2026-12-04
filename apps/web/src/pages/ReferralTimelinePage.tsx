/**
 * Referral timeline (Module 3, R7): for each referral, when it was submitted, reached
 * each stage and closed (hired, not selected, withdrawn), and the days taken.
 * HR and Admin. Admin sees no contact details and cannot open a referral; HR can,
 * and can export the filtered list to Excel. Filters live in the address bar.
 */
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import {
  REFERRAL_RESULTS,
  REFERRAL_STAGES,
  referralTimelineQuerySchema,
  type Page,
  type ReferralTimelineItem,
} from '@hr/shared';
import { useAuth } from '../auth/AuthProvider';
import { Button, buttonVariants } from '../components/ui/button';
import { Alert, Badge, Card, Spinner } from '../components/ui/display';
import { Field, Input, Select } from '../components/ui/form-controls';
import { api, download } from '../lib/api';
import {
  formatDay,
  formatDays,
  REFERRAL_RESULT_LABEL,
  REFERRAL_RESULT_TONE,
  REFERRAL_STAGE_LABEL,
  REFERRAL_STATUS_LABEL,
} from '../lib/format';

const PAGE_SIZE = 20;
const KEYS = ['search', 'state', 'result', 'closedFrom', 'closedTo', 'sort', 'page'] as const;
type Changes = Partial<Record<(typeof KEYS)[number], string | number | undefined>>;

export function ReferralTimelinePage() {
  const { can } = useAuth();
  const isHr = can('referral.manage');
  const [params, setParams] = useSearchParams();
  const parsed = referralTimelineQuerySchema.safeParse(
    Object.fromEntries([...params].filter(([, value]) => value !== '')),
  );
  // A mistyped address falls back to the full list instead of an error.
  const query = parsed.success ? parsed.data : referralTimelineQuerySchema.parse({});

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
  const filters = toParams({ page: query.page });
  const apiParams = new URLSearchParams(filters);
  apiParams.set('pageSize', String(PAGE_SIZE));

  const list = useQuery({
    queryKey: ['referral-timeline', apiParams.toString()],
    queryFn: () => api<Page<ReferralTimelineItem>>(`/referrals/timeline?${apiParams}`),
    placeholderData: keepPreviousData,
  });
  const exported = useMutation({
    mutationFn: () => {
      const all = toParams({});
      all.delete('page');
      return download(`/referrals/timeline/export?${all}`, 'referral_timeline.xlsx');
    },
  });

  const totalPages = list.data ? Math.max(1, Math.ceil(list.data.total / PAGE_SIZE)) : 1;
  const filtered = KEYS.some((k) => k !== 'sort' && k !== 'page' && query[k]);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-[28px] font-bold">Referral timeline</h1>
          <p className="text-[15px] text-muted">
            When each referral was submitted, moved to each stage and closed, and how long it took.
          </p>
        </div>
        {isHr ? (
          <div className="flex flex-wrap gap-2">
            <Link to="/referrals/manage" className={buttonVariants({ variant: 'outline' })}>
              Manage referrals
            </Link>
            <Button
              variant="outline"
              disabled={exported.isPending || !list.data?.total}
              onClick={() => exported.mutate()}
            >
              {exported.isPending ? 'Preparing…' : 'Export to Excel'}
            </Button>
          </div>
        ) : null}
      </header>
      {exported.isError ? (
        <Alert tone="danger">Could not export. {exported.error.message}</Alert>
      ) : null}

      <Card>
        <div className="grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-5">
          <form
            role="search"
            className="flex items-end gap-2 sm:col-span-2 xl:col-span-5"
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
                  placeholder="Candidate, referral ID, referrer"
                />
              )}
            </Field>
            <Button type="submit" variant="outline">
              Search
            </Button>
          </form>
          <Field label="Open or closed">
            {(id) => (
              <Select
                id={id}
                value={query.state ?? ''}
                onChange={(e) => apply({ state: e.target.value })}
              >
                <option value="">All</option>
                <option value="open">Open</option>
                <option value="closed">Closed</option>
              </Select>
            )}
          </Field>
          <Field label="Result">
            {(id) => (
              <Select
                id={id}
                value={query.result ?? ''}
                onChange={(e) => apply({ result: e.target.value })}
              >
                <option value="">All</option>
                {REFERRAL_RESULTS.map((r) => (
                  <option key={r} value={r}>
                    {REFERRAL_RESULT_LABEL[r]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Closed from">
            {(id) => (
              <Input
                id={id}
                type="date"
                value={query.closedFrom ?? ''}
                max={query.closedTo}
                onChange={(e) => apply({ closedFrom: e.target.value })}
              />
            )}
          </Field>
          <Field label="Closed until">
            {(id) => (
              <Input
                id={id}
                type="date"
                value={query.closedTo ?? ''}
                min={query.closedFrom}
                onChange={(e) => apply({ closedTo: e.target.value })}
              />
            )}
          </Field>
          <Field label="Order">
            {(id) => (
              <Select id={id} value={query.sort} onChange={(e) => apply({ sort: e.target.value })}>
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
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
            <Alert tone="danger">Could not load the timeline. {list.error.message}</Alert>
          </div>
        ) : null}
        {list.data && list.data.items.length === 0 ? (
          <div className="flex flex-col items-start gap-3 border-t border-border p-6">
            <p className="text-muted">{filtered ? 'No referrals match.' : 'No referrals yet.'}</p>
            {filtered || query.page > 1 ? (
              <Button variant="outline" size="sm" onClick={() => setParams({})}>
                Clear filters
              </Button>
            ) : null}
          </div>
        ) : null}

        {list.data && list.data.items.length > 0 ? (
          <>
            {/* Focusable, so the wide table can be scrolled with the keyboard too. */}
            <div className="overflow-x-auto" role="region" aria-label="Referral dates" tabIndex={0}>
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-y border-border text-[13px] text-muted">
                    {[
                      'Referral',
                      'Candidate',
                      'Referred by',
                      ...REFERRAL_STAGES.map((s) => REFERRAL_STAGE_LABEL[s]),
                      'Closed',
                    ].map((h) => (
                      <th key={h} scope="col" className="px-3 py-3 font-semibold whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((r) => {
                    const t = r.timeline;
                    return (
                      <tr
                        key={r.id}
                        className="border-b border-subtle text-sm whitespace-nowrap hover:bg-subtle/60"
                      >
                        <td className="px-3 py-3.5">
                          {isHr ? (
                            <Link
                              to={`/referrals/manage/${r.id}`}
                              className="font-semibold text-primary-ink underline-offset-4 hover:underline"
                            >
                              {r.referralNo}
                            </Link>
                          ) : (
                            <span className="font-semibold">{r.referralNo}</span>
                          )}
                          <span className="block text-[13px] text-muted">
                            {REFERRAL_STATUS_LABEL[r.status]}
                          </span>
                        </td>
                        <td className="min-w-36 px-3 py-3.5 whitespace-normal">
                          {r.candidateName}
                          {r.position ? (
                            <span className="block text-[13px] text-muted">
                              {r.position}
                              {r.requestNo ? ` · ${r.requestNo}` : ''}
                            </span>
                          ) : null}
                        </td>
                        <td className="min-w-28 px-3 py-3.5 whitespace-normal">{r.referrerName}</td>
                        {REFERRAL_STAGES.map((s) => (
                          <td key={s} className="px-3 py-3.5">
                            {t.stages[s] ? (
                              formatDay(t.stages[s])
                            ) : (
                              <span className="text-muted" aria-label="not reached">
                                –
                              </span>
                            )}
                          </td>
                        ))}
                        <td className="px-3 py-3.5">
                          <span className="flex flex-col items-start gap-1">
                            {t.closed ? (
                              <>
                                {formatDay(t.closed.at)}
                                <Badge tone={REFERRAL_RESULT_TONE[t.closed.result]}>
                                  {REFERRAL_RESULT_LABEL[t.closed.result]}
                                </Badge>
                              </>
                            ) : (
                              <span className="text-muted">Open</span>
                            )}
                            <span className="text-[13px] text-muted">
                              {formatDays(t.days, !t.closed)}
                            </span>
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <nav
              aria-label="Pages"
              className="flex items-center justify-between gap-3 p-4 text-sm text-muted"
            >
              <span>
                {list.data.total} referral{list.data.total === 1 ? '' : 's'} · page {query.page} of{' '}
                {totalPages}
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
