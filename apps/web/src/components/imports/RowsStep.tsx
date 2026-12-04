/**
 * The checked rows of an import, by what needs attention; one row opens below the list.
 * While the import is being checked, rows can be chosen (or a whole tab) and left out or
 * brought back together (D5B).
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type {
  ImportBatch,
  ImportBulkDecide,
  ImportBulkResult,
  ImportRow,
  ImportRowFilter,
  Page,
} from '@hr/shared';
import { api } from '../../lib/api';
import { ACTION_LABEL, plural, VERIFICATION_LABEL } from '../../lib/import-format';
import { Button } from '../ui/button';
import { Alert, Badge, Card, Spinner } from '../ui/display';
import { RowPanel } from './RowPanel';

const PAGE_SIZE = 50;
const FILTERS: {
  value: ImportRowFilter;
  label: string;
  count?: (b: ImportBatch) => number | undefined;
}[] = [
  { value: 'errors', label: 'Must be fixed', count: (b) => b.errorRows },
  { value: 'duplicates', label: 'Possible duplicates', count: (b) => b.duplicateRows },
  // Counted only while the import is being checked.
  {
    value: 'review',
    label: 'Please look',
    count: (b) => (b.status === 'VALIDATED' ? b.reviewRows : undefined),
  },
  { value: 'valid', label: 'Ready', count: (b) => b.validRows },
  { value: 'skipped', label: 'Left out', count: (b) => b.skippedRows },
  { value: 'all', label: 'All rows', count: (b) => b.totalRows },
];

export function RowsStep({ batch }: { batch: ImportBatch }) {
  const [filter, setFilter] = useState<ImportRowFilter>(batch.errorRows > 0 ? 'errors' : 'all');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Record<string, ImportRow>>({});
  const [wholeTab, setWholeTab] = useState(false);
  const choosing = batch.status === 'VALIDATED';
  const clear = () => {
    setChosen({});
    setWholeTab(false);
  };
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
  const items = rows.data?.items ?? [];
  const chosenRows = Object.values(chosen);
  const allOnPage = items.length > 0 && items.every((r) => chosen[r.id]);
  const toggle = (r: ImportRow, on: boolean) => {
    setWholeTab(false);
    setChosen((c) => {
      const next = { ...c };
      if (on) next[r.id] = r;
      else delete next[r.id];
      return next;
    });
  };
  const tabLabel = FILTERS.find((f) => f.value === filter)!.label;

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
                clear();
              }}
            >
              {f.label}
              {f.count?.(batch) !== undefined ? ` (${f.count(batch)})` : ''}
            </Button>
          ))}
        </div>
        {choosing && chosenRows.length > 0 && rows.data ? (
          <BulkBar
            key={`${filter}-${page}`}
            batch={batch}
            filter={filter}
            tabLabel={tabLabel}
            chosen={chosenRows}
            wholeTab={wholeTab ? rows.data.total : null}
            canChooseTab={allOnPage && rows.data.total > items.length}
            onChooseTab={setWholeTab}
            onDone={clear}
          />
        ) : null}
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
                    {choosing ? (
                      <th scope="col" className="w-10 px-3 py-3">
                        <input
                          type="checkbox"
                          aria-label="Choose every row on this page"
                          className="size-4 accent-primary"
                          checked={allOnPage}
                          onChange={(e) => {
                            for (const r of items) toggle(r, e.target.checked);
                          }}
                        />
                      </th>
                    ) : null}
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
                      {choosing ? (
                        <td className="px-3 py-3">
                          <input
                            type="checkbox"
                            aria-label={`Choose row ${r.rowNumber} (${r.mapped.fullName ?? 'no name'})`}
                            className="size-4 accent-primary"
                            checked={Boolean(chosen[r.id])}
                            onChange={(e) => toggle(r, e.target.checked)}
                          />
                        </td>
                      ) : null}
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
                  onClick={() => {
                    setPage(page - 1);
                    clear();
                  }}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => {
                    setPage(page + 1);
                    clear();
                  }}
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

/**
 * Leave out (or, on "Left out", bring back) the chosen rows or the whole tab. Asks first;
 * if anything changed meanwhile, nothing is changed and HR reloads.
 */
function BulkBar({
  batch,
  filter,
  tabLabel,
  chosen,
  wholeTab,
  canChooseTab,
  onChooseTab,
  onDone,
}: {
  batch: ImportBatch;
  filter: ImportRowFilter;
  tabLabel: string;
  chosen: ImportRow[];
  /** The number of rows in the tab, when the whole tab is chosen. */
  wholeTab: number | null;
  canChooseTab: boolean;
  onChooseTab: (on: boolean) => void;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const action = filter === 'skipped' ? 'CREATE' : 'SKIP';
  const count = wholeTab ?? chosen.length;
  const verb = action === 'SKIP' ? 'Leave out' : 'Bring back';

  const run = useMutation({
    mutationFn: () =>
      api<ImportBulkResult>(`/imports/${batch.id}/rows/decide`, {
        method: 'POST',
        body: {
          action,
          ...(wholeTab !== null
            ? { tab: { filter, count: wholeTab } }
            : { rows: chosen.map((r) => ({ id: r.id, version: r.version })) }),
        } satisfies ImportBulkDecide,
      }),
    onSuccess: async (result) => {
      queryClient.setQueryData(['import', batch.id], result.batch);
      await queryClient.invalidateQueries({ queryKey: ['import-rows', batch.id] });
      await queryClient.invalidateQueries({ queryKey: ['import-row'] });
      setAsking(false);
      setDone(
        `${plural(result.rows, 'row')} ${action === 'SKIP' ? 'left out' : 'brought back'}.` +
          (result.sameAsCleared
            ? ` ${plural(result.sameAsCleared, 'row')} marked “same as” one of them now ${result.sameAsCleared === 1 ? 'needs' : 'need'} your choice again: use Tidy up, or open ${result.sameAsCleared === 1 ? 'it' : 'them'}.`
            : ''),
      );
    },
  });

  if (done) {
    return (
      <div role="region" aria-label="Chosen rows" className="border-t border-border p-4">
        <Alert tone="info" title={done}>
          <Button size="sm" variant="outline" className="mt-3" onClick={onDone}>
            OK
          </Button>
        </Alert>
      </div>
    );
  }
  return (
    <div
      role="region"
      aria-label="Chosen rows"
      className="flex flex-col gap-3 border-t border-border bg-subtle/60 p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-2 font-semibold">
          {wholeTab !== null
            ? `All ${plural(wholeTab, 'row')} in “${tabLabel}” chosen`
            : `${plural(chosen.length, 'row')} chosen`}
        </span>
        <Button size="sm" variant="outline" onClick={() => setAsking(true)}>
          {verb} {wholeTab !== null ? 'all' : 'chosen'}
        </Button>
        <Button size="sm" variant="outline" onClick={onDone}>
          Clear
        </Button>
      </div>
      {canChooseTab && wholeTab === null ? (
        <p className="text-sm">
          Only the rows on this page are chosen.{' '}
          <button
            type="button"
            className="font-semibold text-primary underline underline-offset-2"
            onClick={() => onChooseTab(true)}
          >
            Choose all rows in “{tabLabel}”
          </button>
        </p>
      ) : null}
      {wholeTab !== null ? (
        <p className="text-sm">
          <button
            type="button"
            className="font-semibold text-primary underline underline-offset-2"
            onClick={() => onChooseTab(false)}
          >
            Only this page
          </button>
        </p>
      ) : null}
      {asking ? (
        <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
          <p className="text-sm">
            {action === 'SKIP'
              ? `Leave out ${plural(count, 'row')}? They are not imported. You can bring them back from “Left out” until you confirm the import.`
              : `Bring back ${plural(count, 'row')}? Each comes back as a new person; a possible duplicate needs your choice again.`}
            {action === 'SKIP' && filter === 'duplicates'
              ? ' Many possible duplicates are the same person twice in this file: “Tidy up → Same person” keeps one of each instead.'
              : ''}
          </p>
          {run.isError ? <Alert tone="danger">{run.error.message}</Alert> : null}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={run.isPending} onClick={() => run.mutate()}>
              {run.isPending ? 'Working…' : `${verb} ${plural(count, 'row')}`}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setAsking(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
