/** My referrals (Module 3): tiles and list. Only the signed-in person's own referrals. */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import type { MyReferral, MyReferralCounts, Page } from '@hr/shared';
import { useAuth } from '../auth/AuthProvider';
import { Button, buttonVariants } from '../components/ui/button';
import { Alert, Badge, Card, Spinner } from '../components/ui/display';
import { api } from '../lib/api';
import {
  formatDay,
  REFERRAL_CATEGORY_LABEL,
  REFERRAL_STATUS_LABEL,
  REFERRAL_STATUS_TONE,
} from '../lib/format';

const PAGE_SIZE = 10;

export function MyReferralsPage() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const go = (p: number) => setParams(p > 1 ? { page: String(p) } : {});

  const counts = useQuery({
    queryKey: ['my-referrals', 'summary'],
    queryFn: () => api<MyReferralCounts>('/referrals/mine/summary'),
  });
  const list = useQuery({
    queryKey: ['my-referrals', page],
    queryFn: () => api<Page<MyReferral>>(`/referrals/mine?page=${page}&pageSize=${PAGE_SIZE}`),
    placeholderData: keepPreviousData,
  });
  const totalPages = list.data ? Math.max(1, Math.ceil(list.data.total / PAGE_SIZE)) : 1;
  const tiles: [string, number | undefined][] = [
    ['Total referrals', counts.data?.total],
    ['Submitted', counts.data?.submitted],
    ['Under review', counts.data?.underReview],
    ['Shortlisted', counts.data?.shortlisted],
    ['Joined', counts.data?.joined],
  ];

  return (
    <div className="flex flex-col gap-7">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-[28px] font-bold">My referrals</h1>
        {can('referral.create') ? (
          <Link to="/referrals/new" className={buttonVariants()}>
            <Plus aria-hidden />
            Refer a candidate
          </Link>
        ) : null}
      </header>

      <section
        aria-label="Summary"
        className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-5"
      >
        {tiles.map(([label, value]) => (
          <Card key={label} className="flex flex-col gap-1.5 p-5">
            <span className="text-sm text-muted">{label}</span>
            <span className="text-3xl font-bold tabular-nums">{value ?? '–'}</span>
          </Card>
        ))}
      </section>

      <Card>
        {list.isPending ? (
          <div className="px-4">
            <Spinner />
          </div>
        ) : null}
        {list.isError ? (
          <div className="p-4">
            <Alert tone="danger">Could not load your referrals. {list.error.message}</Alert>
          </div>
        ) : null}
        {list.data?.total === 0 ? (
          <div className="flex flex-col items-start gap-3 p-6">
            <p className="text-muted">You haven’t referred anyone yet.</p>
            <Link to="/opportunities" className={buttonVariants({ variant: 'outline' })}>
              See open opportunities
            </Link>
          </div>
        ) : null}

        {list.data && list.data.items.length > 0 ? (
          <>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-border text-[13px] text-muted">
                    {[
                      'Referral ID',
                      'Candidate',
                      'Domain',
                      'Position',
                      'Type',
                      'Submitted',
                      'Status',
                      'Last updated',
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
                          to={`/referrals/${r.id}`}
                          className="font-semibold text-primary-ink underline-offset-4 hover:underline"
                        >
                          {r.referralNo}
                        </Link>
                      </td>
                      <td className="min-w-32 px-3 py-3.5 whitespace-normal">{r.candidateName}</td>
                      <td className="min-w-32 px-3 py-3.5 whitespace-normal">{r.domain}</td>
                      <td className="min-w-32 px-3 py-3.5 whitespace-normal">
                        {r.position ?? '–'}
                      </td>
                      <td className="px-3 py-3.5">{REFERRAL_CATEGORY_LABEL[r.category]}</td>
                      <td className="px-3 py-3.5">{formatDay(r.submittedAt)}</td>
                      <td className="px-3 py-3.5">
                        <Badge tone={REFERRAL_STATUS_TONE[r.status]}>
                          {REFERRAL_STATUS_LABEL[r.status]}
                        </Badge>
                      </td>
                      <td className="px-3 py-3.5">{formatDay(r.lastUpdatedAt)}</td>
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
                {list.data.total} referral{list.data.total === 1 ? '' : 's'} · page {page} of{' '}
                {totalPages}
              </span>
              <span className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => go(page - 1)}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => go(page + 1)}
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
