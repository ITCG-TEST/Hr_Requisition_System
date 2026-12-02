/** The checked rows of an import, by what needs attention; one row opens below the list. */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { ImportBatch, ImportRow, ImportRowFilter, Page } from '@hr/shared';
import { api } from '../../lib/api';
import { ACTION_LABEL, plural, VERIFICATION_LABEL } from '../../lib/import-format';
import { Button } from '../ui/button';
import { Alert, Badge, Card, Spinner } from '../ui/display';
import { RowPanel } from './RowPanel';

const PAGE_SIZE = 50;
const FILTERS: { value: ImportRowFilter; label: string; count?: (b: ImportBatch) => number }[] = [
  { value: 'errors', label: 'Must be fixed', count: (b) => b.errorRows },
  { value: 'duplicates', label: 'Possible duplicates', count: (b) => b.duplicateRows },
  { value: 'review', label: 'Please look' },
  { value: 'valid', label: 'Ready', count: (b) => b.validRows },
  { value: 'skipped', label: 'Left out', count: (b) => b.skippedRows },
  { value: 'all', label: 'All rows', count: (b) => b.totalRows },
];

export function RowsStep({ batch }: { batch: ImportBatch }) {
  const [filter, setFilter] = useState<ImportRowFilter>(batch.errorRows > 0 ? 'errors' : 'all');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const rows = useQuery({
    queryKey: ['import-rows', batch.id, filter, page],
    queryFn: () =>
      api<Page<ImportRow>>(
        `/imports/${batch.id}/rows?filter=${filter}&page=${page}&pageSize=${PAGE_SIZE}`,
      ),
    placeholderData: keepPreviousData,
  });
  const totalPages = rows.data ? Math.max(1, Math.ceil(rows.data.total / PAGE_SIZE)) : 1;
  const problems = (r: ImportRow) => r.issues.filter((i) => i.severity === 'error');

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5 p-4">
          {FILTERS.map((f) => (
            <Button
              key={f.value}
              size="sm"
              variant={f.value === filter ? 'primary' : 'outline'}
              aria-pressed={f.value === filter}
              className="rounded-full"
              onClick={() => {
                setFilter(f.value);
                setPage(1);
              }}
            >
              {f.label}
              {f.count ? ` (${f.count(batch)})` : ''}
            </Button>
          ))}
        </div>
        {rows.isPending ? (
          <div className="px-4">
            <Spinner />
          </div>
        ) : null}
        {rows.isError ? (
          <div className="p-4">
            <Alert tone="danger">Could not load the rows. {rows.error.message}</Alert>
          </div>
        ) : null}
        {rows.data?.total === 0 ? (
          <p className="border-t border-border p-6 text-muted">No rows here.</p>
        ) : null}
        {rows.data && rows.data.items.length > 0 ? (
          <>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-y border-border text-[13px] text-muted">
                    {['Row', 'Name', 'Phone · Email', 'Problems', 'Decision', ''].map((h) => (
                      <th key={h || 'open'} scope="col" className="px-3 py-3 font-semibold">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.data.items.map((r) => (
                    <tr
                      key={r.id}
                      className={`border-b border-subtle ${open === r.id ? 'bg-primary-soft/50' : 'hover:bg-subtle/60'}`}
                    >
                      <td className="px-3 py-3 tabular-nums">{r.rowNumber}</td>
                      <td className="min-w-36 px-3 py-3 break-words">
                        {r.mapped.fullName ?? <span className="text-muted">(no name)</span>}
                        {r.possibleDuplicate ? (
                          <span className="mt-1 block">
                            <Badge tone="warning">Possible duplicate</Badge>
                          </span>
                        ) : null}
                      </td>
                      <td className="min-w-40 px-3 py-3 break-words text-muted">
                        {[r.mapped.phone, r.mapped.email].filter(Boolean).join(' · ') || '–'}
                      </td>
                      <td className="min-w-48 px-3 py-3">
                        {problems(r).length
                          ? `${problems(r)[0]!.message}${problems(r).length > 1 ? ` (+${problems(r).length - 1})` : ''}`
                          : '–'}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        {batch.status === 'IMPORTED' && r.action !== 'SKIP'
                          ? VERIFICATION_LABEL[r.verification.status]
                          : r.sameAs
                            ? `Same as row ${r.sameAs.rowNumber}`
                            : ACTION_LABEL[r.action]}
                      </td>
                      <td className="px-3 py-3">
                        <Button
                          size="sm"
                          variant="outline"
                          aria-label={`Open row ${r.rowNumber}`}
                          onClick={() => setOpen(r.id)}
                        >
                          Open
                        </Button>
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
                {plural(rows.data.total, 'row')} · page {page} of {totalPages}
              </span>
              <span className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage(page - 1)}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => setPage(page + 1)}
                >
                  Next
                </Button>
              </span>
            </nav>
          </>
        ) : null}
      </Card>
      {open ? (
        <RowPanel key={open} batch={batch} rowId={open} onClose={() => setOpen(null)} />
      ) : null}
    </div>
  );
}
