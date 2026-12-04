/**
 * HR's list of all referrals (Module 3, R5). Search and filters live in the
 * address bar, so Back and shared links work.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import {
  hrReferralQuerySchema,
  REFERRAL_CATEGORIES,
  REFERRAL_STATUSES,
  type HrReferral,
  type Page,
  type ReferralFormOptions,
} from '@hr/shared';
import { useAuth } from '../auth/AuthProvider';
import { Button, buttonVariants } from '../components/ui/button';
import { Alert, Badge, Card, Spinner } from '../components/ui/display';
import { Field, Input, Select } from '../components/ui/form-controls';
import { api } from '../lib/api';
import {
  formatDay,
  REFERRAL_CATEGORY_LABEL,
  REFERRAL_STATUS_LABEL,
  REFERRAL_STATUS_TONE,
} from '../lib/format';

const PAGE_SIZE = 20;

export function HrReferralsPage() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  // A mistyped address falls back to the full list instead of an error.
  const parsed = hrReferralQuerySchema.safeParse(
    Object.fromEntries([...params].filter(([, value]) => value !== '')),
  );
  const query = parsed.success ? parsed.data : hrReferralQuerySchema.parse({});

  const toParams = (changes: Record<string, string | number | undefined>) => {
    const all = { ...query, page: 1, ...changes };
    const next = new URLSearchParams();
    for (const key of ['search', 'status', 'category', 'domainId', 'sort', 'page'] as const) {
      const value = all[key];
      const isDefault = (key === 'sort' && value === 'newest') || (key === 'page' && value === 1);
      if (value && !isDefault) next.set(key, String(value));
    }
    return next;
  };
  const apply = (changes: Record<string, string | number | undefined>) =>
    setParams(toParams(changes));

  const apiParams = toParams({ page: query.page });
  apiParams.set('pageSize', String(PAGE_SIZE));
  const list = useQuery({
    queryKey: ['hr-referrals', 'list', apiParams.toString()],
    queryFn: () => api<Page<HrReferral>>(`/referrals/manage?${apiParams}`),
    placeholderData: keepPreviousData,
  });
  const options = useQuery({
    queryKey: ['referral-form-options'],
    queryFn: () => api<ReferralFormOptions>('/referrals/form-options'),
    enabled: can('referral.create'),
  });

  const totalPages = list.data ? Math.max(1, Math.ceil(list.data.total / PAGE_SIZE)) : 1;
  const filtered = Boolean(query.search || query.status || query.category || query.domainId);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-[28px] font-bold">Manage referrals</h1>
          <p className="text-[15px] text-muted">
            People recommended by employees. Open one to review it and change its status.
          </p>
        </div>
        <Link to="/referrals/timeline" className={buttonVariants({ variant: 'outline' })}>
          Timeline view
        </Link>
      </header>

      <Card>
        <div className="grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-4">
          <form
            role="search"
            className="flex items-end gap-2 sm:col-span-2 xl:col-span-4"
            onSubmit={(e) => {
              e.preventDefault();
              const search = String(new FormData(e.currentTarget).get('search') ?? '').trim();
              apply({ search });
            }}
          >
            <Field label="Search" className="min-w-0 flex-1">
              {(id) => (
                <Input
                  // Starts again from the address, e.g. after Back or "Clear filters".
                  key={query.search ?? ''}
                  id={id}
                  name="search"
                  maxLength={100}
                  defaultValue={query.search ?? ''}
                  placeholder="Name, referral ID, phone, email, referrer"
                />
              )}
            </Field>
            <Button type="submit" variant="outline">
              Search
            </Button>
          </form>
          <Field label="Status">
            {(id) => (
              <Select
                id={id}
                value={query.status ?? ''}
                onChange={(e) => apply({ status: e.target.value })}
              >
                <option value="">All</option>
                {REFERRAL_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {REFERRAL_STATUS_LABEL[s]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Type">
            {(id) => (
              <Select
                id={id}
                value={query.category ?? ''}
                onChange={(e) => apply({ category: e.target.value })}
              >
                <option value="">All</option>
                {REFERRAL_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {REFERRAL_CATEGORY_LABEL[c]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Domain">
            {(id) => (
              <Select
                id={id}
                value={query.domainId ?? ''}
                onChange={(e) => apply({ domainId: e.target.value })}
              >
                <option value="">All</option>
                {options.data?.domains.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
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
            <Alert tone="danger">Could not load the referrals. {list.error.message}</Alert>
          </div>
        ) : null}
        {list.data && list.data.items.length === 0 ? (
          <div className="flex flex-col items-start gap-3 border-t border-border p-6">
            <p className="text-muted">
              {filtered ? 'No referrals match.' : 'No referrals here yet.'}
            </p>
            {filtered || query.page > 1 ? (
              <Button variant="outline" size="sm" onClick={() => setParams({})}>
                Clear filters
              </Button>
            ) : null}
          </div>
        ) : null}

        {list.data && list.data.items.length > 0 ? (
          <>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-y border-border text-[13px] text-muted">
                    {[
                      'Referral ID',
                      'Candidate',
                      'Domain',
                      'Position',
                      'Type',
                      'Referred by',
                      'Submitted',
                      'Status',
                    ].map((h) => (
                      <th key={h} scope="col" className="px-3 py-3 font-semibold">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((r) => (
                    <tr
                      key={r.id}
                      className="border-b border-subtle text-sm whitespace-nowrap hover:bg-subtle/60"
                    >
                      <td className="px-3 py-3.5">
                        <Link
                          to={`/referrals/manage/${r.id}`}
                          state={{ list: params.toString() }}
                          className="font-semibold text-primary-ink underline-offset-4 hover:underline"
                        >
                          {r.referralNo}
                        </Link>
                      </td>
                      <td className="min-w-36 px-3 py-3.5 whitespace-normal">
                        <span className="flex flex-col items-start gap-1">
                          {r.candidateName}
                          {r.possibleDuplicate ? (
                            <Badge tone="warning">Possible duplicate</Badge>
                          ) : null}
                        </span>
                      </td>
                      <td className="min-w-28 px-3 py-3.5 whitespace-normal">{r.domain}</td>
                      <td className="min-w-32 px-3 py-3.5 whitespace-normal">
                        {r.position ?? '–'}
                        {r.requestNo ? (
                          <span className="block text-[13px] whitespace-nowrap text-muted">
                            {r.requestNo}
                          </span>
                        ) : null}
                      </td>
                      <td className="min-w-28 px-3 py-3.5 whitespace-normal">
                        {REFERRAL_CATEGORY_LABEL[r.category]}
                      </td>
                      <td className="min-w-28 px-3 py-3.5 whitespace-normal">{r.referrerName}</td>
                      <td className="px-3 py-3.5">{formatDay(r.submittedAt)}</td>
                      <td className="px-3 py-3.5">
                        <Badge tone={REFERRAL_STATUS_TONE[r.status]}>
                          {REFERRAL_STATUS_LABEL[r.status]}
                        </Badge>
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
