/**
 * Manager approvals (prototype screen 4): requisitions from my direct
 * reports that are waiting for me, and the ones I have decided.
 * Opening one shows the full requisition with the decision panel.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import {
  MANAGER_QUEUE_FILTERS,
  type ManagerQueueFilter,
  type ManagerQueueItem,
  type Page,
} from '@hr/shared';
import { useCurrentUser } from '../auth/AuthProvider';
import { Button } from '../components/ui/button';
import { Alert, Badge, Card, Spinner } from '../components/ui/display';
import { api } from '../lib/api';
import {
  formatDate,
  MANAGER_STATUS_LABEL,
  PRIORITY_LABEL,
  RECRUITMENT_STATUS_LABEL,
} from '../lib/format';

const PAGE_SIZE = 20;
const FILTER_LABEL: Record<ManagerQueueFilter, string> = {
  pending: 'Waiting for me',
  decided: 'Decided or cancelled',
};

export function ManagerQueuePage() {
  const user = useCurrentUser();
  const [params, setParams] = useSearchParams();
  const filter: ManagerQueueFilter = params.get('filter') === 'decided' ? 'decided' : 'pending';
  const page = Math.max(1, Number(params.get('page')) || 1);

  const queue = useQuery({
    queryKey: ['requisitions', 'manager-queue', filter, page],
    queryFn: () =>
      api<Page<ManagerQueueItem>>(
        `/requisitions/manager-queue?filter=${filter}&page=${page}&pageSize=${PAGE_SIZE}`,
      ),
    placeholderData: keepPreviousData,
  });
  const totalPages = queue.data ? Math.max(1, Math.ceil(queue.data.total / PAGE_SIZE)) : 1;
  const go = (f: ManagerQueueFilter, p = 1) =>
    setParams({ ...(f !== 'pending' ? { filter: f } : {}), ...(p > 1 ? { page: String(p) } : {}) });

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <p className="text-sm text-muted">
          {user.fullName}
          {user.designation ? ` · ${user.designation}` : ''}
        </p>
        <h1 className="text-[28px] font-bold">Approvals</h1>
        <p className="text-[15px] text-muted">
          Requisitions raised by people who report to you. You can’t approve your own.
        </p>
      </header>

      <Card>
        <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5 p-4">
          {MANAGER_QUEUE_FILTERS.map((f) => (
            <Button
              key={f}
              size="sm"
              variant={f === filter ? 'primary' : 'outline'}
              aria-pressed={f === filter}
              className="rounded-full"
              onClick={() => go(f)}
            >
              {FILTER_LABEL[f]}
            </Button>
          ))}
        </div>

        {queue.isPending ? (
          <div className="px-4">
            <Spinner />
          </div>
        ) : null}
        {queue.isError ? (
          <div className="p-4">
            <Alert tone="danger">Could not load your approvals. {queue.error.message}</Alert>
          </div>
        ) : null}
        {queue.data && queue.data.items.length === 0 ? (
          <p className="border-t border-border p-6 text-muted">
            {filter === 'pending'
              ? 'Nothing is waiting for you.'
              : 'You haven’t decided any requisitions yet.'}
          </p>
        ) : null}

        {queue.data && queue.data.items.length > 0 ? (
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
                      Raised by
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
                  {queue.data.items.map((r) => (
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
                        {r.managerCycle > 1 ? (
                          <span className="ml-2 text-[13px] text-muted">resubmitted</span>
                        ) : null}
                      </td>
                      <td className="px-4 py-3.5">{r.jobRole}</td>
                      <td className="px-4 py-3.5">{r.requesterName}</td>
                      <td className="px-4 py-3.5 tabular-nums">{r.vacancyCount}</td>
                      <td className="px-4 py-3.5">{PRIORITY_LABEL[r.priority]}</td>
                      <td className="px-4 py-3.5">{formatDate(r.requisitionDate)}</td>
                      <td className="px-4 py-3.5">
                        <Badge
                          tone={
                            r.recruitmentStatus === 'CANCELLED'
                              ? 'neutral'
                              : r.managerStatus === 'APPROVED'
                                ? 'success'
                                : r.managerStatus === 'REJECTED'
                                  ? 'danger'
                                  : r.managerStatus === 'PENDING'
                                    ? 'warning'
                                    : 'info'
                          }
                        >
                          {r.recruitmentStatus === 'CANCELLED'
                            ? RECRUITMENT_STATUS_LABEL.CANCELLED
                            : MANAGER_STATUS_LABEL[r.managerStatus]}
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
                {queue.data.total} requisition{queue.data.total === 1 ? '' : 's'} · page {page} of{' '}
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
