/**
 * Employee dashboard (prototype screen 2): summary tiles and "My requisitions".
 * The filter and page live in the address bar (?filter=open&page=2), so the
 * browser Back button and shared links work as expected.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  BellRing,
  Briefcase,
  ChevronLeft,
  ChevronRight,
  FileText,
  Plus,
  TrendingUp,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import {
  MY_REQUISITION_FILTERS,
  type MyRequisitionCounts,
  type MyRequisitionFilter,
  type Page,
  type RequisitionSummary,
} from '@hr/shared';
import { useAuth, useCurrentUser } from '../auth/AuthProvider';
import { Button, buttonVariants } from '../components/ui/button';
import { Alert, Badge, Card, Spinner } from '../components/ui/display';
import { api } from '../lib/api';
import { formatDate, overallStatus, PRIORITY_LABEL } from '../lib/format';
import { cn } from '../lib/utils';

const PAGE_SIZE = 10;
const FILTER_LABEL: Record<MyRequisitionFilter, string> = {
  all: 'All',
  open: 'In progress',
  closed: 'Closed',
};

export function DashboardPage() {
  const user = useCurrentUser();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const filterParam = params.get('filter');
  const filter: MyRequisitionFilter = (MY_REQUISITION_FILTERS as readonly string[]).includes(
    filterParam ?? '',
  )
    ? (filterParam as MyRequisitionFilter)
    : 'all';
  const page = Math.max(1, Number(params.get('page')) || 1);

  const counts = useQuery({
    queryKey: ['requisitions', 'mine', 'summary'],
    queryFn: () => api<MyRequisitionCounts>('/requisitions/mine/summary'),
  });
  const list = useQuery({
    queryKey: ['requisitions', 'mine', filter, page],
    queryFn: () =>
      api<Page<RequisitionSummary>>(
        `/requisitions/mine?filter=${filter}&page=${page}&pageSize=${PAGE_SIZE}`,
      ),
    placeholderData: keepPreviousData,
  });

  const setFilter = (f: MyRequisitionFilter) => setParams(f === 'all' ? {} : { filter: f });
  const setPage = (p: number) =>
    setParams({ ...(filter !== 'all' ? { filter } : {}), ...(p > 1 ? { page: String(p) } : {}) });
  const totalPages = list.data ? Math.max(1, Math.ceil(list.data.total / PAGE_SIZE)) : 1;

  const tiles: {
    label: string;
    value: number | undefined;
    icon: LucideIcon;
    /** Icon circle colours (each 4.5:1 or more on its circle). */
    tone: string;
    highlight?: boolean;
  }[] = [
    {
      label: 'My requisitions',
      value: counts.data?.total,
      icon: FileText,
      tone: 'bg-[#d9f2e4] text-[#0d5232]',
    },
    {
      label: 'Need your action',
      value: counts.data?.needsYourAction,
      icon: BellRing,
      tone: 'bg-[#ffe7d6] text-[#9a3b0c]',
      highlight: true,
    },
    {
      label: 'Waiting for manager',
      value: counts.data?.waitingForManager,
      icon: Users,
      tone: 'bg-[#dbeafe] text-[#1e40af]',
    },
    {
      label: 'Waiting for HR',
      value: counts.data?.waitingForHr,
      icon: Briefcase,
      tone: 'bg-[#ede4fb] text-[#5b21b6]',
    },
    {
      label: 'In recruitment',
      value: counts.data?.inRecruitment,
      icon: TrendingUp,
      tone: 'bg-[#d9f2e4] text-[#0d5232]',
    },
  ];
  const firstName = user.fullName.trim().split(/\s+/)[0] ?? user.fullName;

  return (
    <div className="flex flex-col gap-7">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-sm font-semibold tracking-wide text-primary-ink uppercase">
            My dashboard
          </p>
          <h1 className="text-[28px] font-bold">
            Welcome back, {firstName}! <span aria-hidden="true">👋</span>
          </h1>
          <p className="text-[15px] text-muted">
            Here’s what’s happening with your requisitions today.
          </p>
        </div>
        {can('requisition.create') ? (
          <Link to="/requisitions/new" className={buttonVariants()}>
            <Plus aria-hidden />
            Raise requisition
          </Link>
        ) : null}
      </header>

      <section
        aria-label="Summary"
        className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-5"
      >
        {tiles.map((t) => (
          <Card
            key={t.label}
            className={cn(
              'flex items-start gap-3 p-5',
              t.highlight && (t.value ?? 0) > 0 && 'border-[#f5b98f] bg-[#fff6ef]',
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                'flex size-11 shrink-0 items-center justify-center rounded-full',
                t.tone,
              )}
            >
              <t.icon className="size-5" />
            </span>
            <span className="flex min-w-0 flex-col gap-1">
              <span className="text-sm font-semibold text-foreground">{t.label}</span>
              <span className="text-3xl font-bold tabular-nums">{t.value ?? '–'}</span>
            </span>
          </Card>
        ))}
      </section>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 p-4">
          <h2 className="text-lg font-semibold">My requisitions</h2>
          <div role="group" aria-label="Filter" className="flex flex-wrap gap-1.5">
            {MY_REQUISITION_FILTERS.map((f) => (
              <Button
                key={f}
                size="sm"
                variant={f === filter ? 'primary' : 'outline'}
                aria-pressed={f === filter}
                className="rounded-full"
                onClick={() => setFilter(f)}
              >
                {FILTER_LABEL[f]}
              </Button>
            ))}
          </div>
        </div>

        {list.isPending ? (
          <div className="px-4">
            <Spinner />
          </div>
        ) : null}
        {list.isError ? (
          <div className="p-4">
            <Alert tone="danger">Could not load your requisitions. {list.error.message}</Alert>
          </div>
        ) : null}

        {list.data && list.data.items.length === 0 ? (
          <div className="flex flex-col items-start gap-3 border-t border-border p-6">
            <p className="text-muted">
              {filter === 'all'
                ? 'You haven’t raised any requisitions yet.'
                : `No ${FILTER_LABEL[filter].toLowerCase()} requisitions.`}
            </p>
            {filter === 'all' && can('requisition.create') ? (
              <Link to="/requisitions/new" className={buttonVariants({ variant: 'outline' })}>
                Raise your first requisition
              </Link>
            ) : null}
          </div>
        ) : null}

        {list.data && list.data.items.length > 0 ? (
          <>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-y border-border text-[13px] text-muted">
                    <th scope="col" className="px-4 py-3 font-semibold">
                      Request no.
                    </th>
                    <th scope="col" className="px-4 py-3 font-semibold">
                      Job role
                    </th>
                    <th scope="col" className="px-4 py-3 font-semibold">
                      Vacancies
                    </th>
                    <th scope="col" className="px-4 py-3 font-semibold">
                      Priority
                    </th>
                    <th scope="col" className="px-4 py-3 font-semibold">
                      Raised on
                    </th>
                    <th scope="col" className="px-4 py-3 font-semibold">
                      Status
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((r) => {
                    const status = overallStatus(r);
                    return (
                      <tr
                        key={r.id}
                        className="border-b border-subtle text-sm whitespace-nowrap hover:bg-subtle/60"
                      >
                        <td className="px-4 py-3.5">
                          <Link
                            to={`/requisitions/${r.id}`}
                            className="font-semibold text-primary-ink underline-offset-4 hover:underline"
                          >
                            {r.requestNo}
                          </Link>
                        </td>
                        <td className="px-4 py-3.5">{r.jobRole}</td>
                        <td className="px-4 py-3.5 tabular-nums">
                          {r.positionsFilled > 0
                            ? `${r.positionsFilled} of ${r.vacancyCount} filled`
                            : r.vacancyCount}
                        </td>
                        <td className="px-4 py-3.5">{PRIORITY_LABEL[r.priority]}</td>
                        <td className="px-4 py-3.5">{formatDate(r.requisitionDate)}</td>
                        <td className="px-4 py-3.5">
                          <Badge tone={status.tone}>{status.label}</Badge>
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
                {list.data.total} requisition{list.data.total === 1 ? '' : 's'} · page {page} of{' '}
                {totalPages}
              </span>
              <span className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage(page - 1)}
                >
                  <ChevronLeft aria-hidden /> Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => setPage(page + 1)}
                >
                  Next <ChevronRight aria-hidden />
                </Button>
              </span>
            </nav>
          </>
        ) : null}
      </Card>
    </div>
  );
}
