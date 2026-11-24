/**
 * HR's recruitment list (Level 10): every requisition both stages approved,
 * with its recruiter, open positions and whether it is published for referrals.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import {
  openPositions,
  RECRUITMENT_FILTERS,
  type Page,
  type RecruitmentFilter,
  type RecruitmentItem,
} from '@hr/shared';
import { Button } from '../components/ui/button';
import { Alert, Badge, Card, Spinner } from '../components/ui/display';
import { api } from '../lib/api';
import { overallStatus, PRIORITY_LABEL } from '../lib/format';

const PAGE_SIZE = 20;
const LABEL: Record<RecruitmentFilter, string> = {
  active: 'Active',
  unassigned: 'No recruiter yet',
  mine: 'Mine',
  on_hold: 'On hold',
  finished: 'Finished',
};
/** Order on screen. */
const FILTERS: RecruitmentFilter[] = ['active', 'unassigned', 'mine', 'on_hold', 'finished'];

export function RecruitmentPage() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('filter');
  const filter: RecruitmentFilter = (RECRUITMENT_FILTERS as readonly string[]).includes(raw ?? '')
    ? (raw as RecruitmentFilter)
    : 'active';
  const page = Math.max(1, Number(params.get('page')) || 1);

  const list = useQuery({
    queryKey: ['requisitions', 'recruitment', filter, page],
    queryFn: () =>
      api<Page<RecruitmentItem>>(
        `/requisitions/recruitment?filter=${filter}&page=${page}&pageSize=${PAGE_SIZE}`,
      ),
    placeholderData: keepPreviousData,
  });
  const totalPages = list.data ? Math.max(1, Math.ceil(list.data.total / PAGE_SIZE)) : 1;
  const go = (f: RecruitmentFilter, p = 1) =>
    setParams({ ...(f !== 'active' ? { filter: f } : {}), ...(p > 1 ? { page: String(p) } : {}) });

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] font-bold">Recruitment</h1>
        <p className="text-[15px] text-muted">
          Requisitions approved by the manager and HR. Open one to assign a recruiter, publish it or
          change its status.
        </p>
      </header>

      <Card>
        <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5 p-4">
          {FILTERS.map((f) => (
            <Button
              key={f}
              size="sm"
              variant={f === filter ? 'primary' : 'outline'}
              aria-pressed={f === filter}
              className="rounded-full"
              onClick={() => go(f)}
            >
              {LABEL[f]}
            </Button>
          ))}
        </div>

        {list.isPending ? (
          <div className="px-4">
            <Spinner />
          </div>
        ) : null}
        {list.isError ? (
          <div className="p-4">
            <Alert tone="danger">Could not load recruitment. {list.error.message}</Alert>
          </div>
        ) : null}
        {list.data && list.data.items.length === 0 ? (
          <p className="border-t border-border p-6 text-muted">No requisitions here.</p>
        ) : null}

        {list.data && list.data.items.length > 0 ? (
          <>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-y border-border text-[13px] text-muted">
                    {[
                      'Request no.',
                      'Job role',
                      'Department',
                      'Recruiter',
                      'Open',
                      'Filled',
                      'Cancelled',
                      'Priority',
                      'Referrals',
                      'Status',
                    ].map((h) => (
                      <th key={h} scope="col" className="px-3 py-3 font-semibold">
                        {h}
                      </th>
                    ))}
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
                        <td className="px-3 py-3.5">
                          <Link
                            to={`/requisitions/${r.id}`}
                            className="font-semibold text-primary-ink underline-offset-4 hover:underline"
                          >
                            {r.requestNo}
                          </Link>
                        </td>
                        <td className="min-w-28 px-3 py-3.5 whitespace-normal">{r.jobRole}</td>
                        <td className="min-w-28 px-3 py-3.5 whitespace-normal">{r.department}</td>
                        <td className="px-3 py-3.5">
                          {r.recruiterName ?? <span className="text-muted">Not assigned</span>}
                        </td>
                        <td className="px-3 py-3.5 font-semibold tabular-nums">
                          {openPositions(r)} of {r.vacancyCount}
                        </td>
                        <td className="px-3 py-3.5 tabular-nums">{r.positionsFilled}</td>
                        <td className="px-3 py-3.5 tabular-nums">{r.positionsCancelled}</td>
                        <td className="px-3 py-3.5">{PRIORITY_LABEL[r.priority]}</td>
                        <td className="px-3 py-3.5">{r.isPublished ? 'Published' : '–'}</td>
                        <td className="px-3 py-3.5">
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
                  onClick={() => go(filter, page - 1)}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => go(filter, page + 1)}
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
