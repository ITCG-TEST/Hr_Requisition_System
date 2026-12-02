/**
 * Verification (Module 2, D6): rows of confirmed imports. Only here does an old row become a
 * candidate (decision J). HR opens a row to approve, link or reject it, or approves or
 * rejects several at once; each row is decided on its own.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import {
  VERIFICATION_STATUSES,
  type BulkResult,
  type Page,
  type VerificationItem,
  type VerificationStatus,
} from '@hr/shared';
import { VerifyPanel } from '../components/imports/VerifyPanel';
import { Button } from '../components/ui/button';
import { Alert, Badge, Card, Spinner } from '../components/ui/display';
import { Field, Input, Textarea } from '../components/ui/form-controls';
import { api } from '../lib/api';
import { formatDate, formatDateTime } from '../lib/format';
import { plural, VERIFICATION_TONE } from '../lib/import-format';

const PAGE_SIZE = 20;
const TABS: { value: VerificationStatus; label: string }[] = [
  { value: 'PENDING', label: 'Waiting' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'DUPLICATE_LINKED', label: 'Linked' },
  { value: 'REJECTED', label: 'Rejected' },
];

export function VerificationPage() {
  const [params, setParams] = useSearchParams();
  const asked = params.get('status') as VerificationStatus | null;
  const status = asked && VERIFICATION_STATUSES.includes(asked) ? asked : 'PENDING';
  const batchId = params.get('batch') ?? '';
  const search = params.get('q') ?? '';
  const page = Math.max(1, Number(params.get('page')) || 1);

  const [typed, setTyped] = useState(search);
  const [selected, setSelected] = useState<Record<string, VerificationItem>>({});
  const [open, setOpen] = useState<VerificationItem | null>(null);

  function show(change: Record<string, string>) {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(change)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!('page' in change)) next.delete('page');
    setParams(next);
    setSelected({});
  }

  const query = new URLSearchParams({
    status,
    page: String(page),
    pageSize: String(PAGE_SIZE),
    ...(batchId ? { batchId } : {}),
    ...(search ? { search } : {}),
  });
  const list = useQuery({
    queryKey: ['verification', 'list', query.toString()],
    queryFn: () => api<Page<VerificationItem>>(`/verification?${query}`),
    placeholderData: keepPreviousData,
  });
  const items = list.data?.items ?? [];
  const totalPages = list.data ? Math.max(1, Math.ceil(list.data.total / PAGE_SIZE)) : 1;
  const waiting = status === 'PENDING';
  const chosen = Object.values(selected);
  const allChosen = items.length > 0 && items.every((i) => selected[i.id]);

  function toggle(item: VerificationItem, on: boolean) {
    setSelected((now) => {
      const next = { ...now };
      if (on) next[item.id] = item;
      else delete next[item.id];
      return next;
    });
  }
  function submitSearch(e: FormEvent) {
    e.preventDefault();
    show({ q: typed.trim() });
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">Verification</h1>
        <p className="text-muted">
          Rows of confirmed imports. A row becomes a candidate only when you approve it, or is added
          to an existing candidate when you link it.
        </p>
      </div>

      <Card>
        <div className="flex flex-col gap-4 p-4">
          <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5">
            {TABS.map((t) => (
              <Button
                key={t.value}
                size="sm"
                variant={t.value === status ? 'primary' : 'outline'}
                aria-pressed={t.value === status}
                className="rounded-full"
                onClick={() => {
                  show({ status: t.value === 'PENDING' ? '' : t.value });
                  setOpen(null);
                }}
              >
                {t.label}
              </Button>
            ))}
          </div>
          <form onSubmit={submitSearch} className="flex flex-wrap items-end gap-2">
            <Field label="Search name, phone or email" className="min-w-0 flex-1 basis-64">
              {(id) => (
                <Input
                  id={id}
                  type="search"
                  maxLength={100}
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                />
              )}
            </Field>
            <Button type="submit" variant="outline">
              Search
            </Button>
          </form>
          {batchId ? (
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <span className="break-words">
                Only rows of <strong>{items[0]?.fileName ?? 'one import'}</strong>
              </span>
              <Button size="sm" variant="outline" onClick={() => show({ batch: '' })}>
                Show every file
              </Button>
            </p>
          ) : null}
        </div>

        {waiting && chosen.length > 0 ? (
          <BulkBar
            chosen={chosen}
            onFinished={() => setSelected({})}
            key={chosen.map((c) => c.id).join()}
          />
        ) : null}

        {list.isPending ? (
          <div className="px-4 pb-4">
            <Spinner />
          </div>
        ) : null}
        {list.isError ? (
          <div className="p-4">
            <Alert tone="danger">Could not load the rows. {list.error.message}</Alert>
          </div>
        ) : null}
        {list.data?.total === 0 ? (
          <p className="border-t border-border p-6 text-muted">
            {search
              ? 'No row matches your search.'
              : waiting
                ? 'Nothing waits for verification.'
                : 'No rows here.'}
          </p>
        ) : null}
        {items.length > 0 ? (
          <>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <caption className="sr-only">Rows to verify</caption>
                <thead>
                  <tr className="border-y border-border text-[13px] text-muted">
                    {waiting ? (
                      <th scope="col" className="w-10 px-3 py-3">
                        <input
                          type="checkbox"
                          aria-label="Choose every row on this page"
                          className="size-4 accent-primary"
                          checked={allChosen}
                          onChange={(e) => {
                            for (const i of items) toggle(i, e.target.checked);
                          }}
                        />
                      </th>
                    ) : null}
                    {[
                      'Name',
                      'File · row',
                      'Phone · Email',
                      'Job role',
                      waiting ? 'Received' : 'Decided',
                      '',
                    ].map((h) => (
                      <th key={h || 'open'} scope="col" className="px-3 py-3 font-semibold">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {items.map((i) => (
                    <tr
                      key={i.id}
                      className={`border-b border-subtle ${open?.id === i.id ? 'bg-primary-soft/50' : 'hover:bg-subtle/60'}`}
                    >
                      {waiting ? (
                        <td className="px-3 py-3">
                          <input
                            type="checkbox"
                            aria-label={`Choose ${i.fullName ?? 'row'} (row ${i.rowNumber} of ${i.fileName})`}
                            className="size-4 accent-primary"
                            checked={Boolean(selected[i.id])}
                            onChange={(e) => toggle(i, e.target.checked)}
                          />
                        </td>
                      ) : null}
                      <td className="min-w-36 px-3 py-3 break-words">
                        <span className="font-semibold">
                          {i.fullName ?? <span className="text-muted">(no name)</span>}
                        </span>
                        {waiting && i.possibleDuplicate ? (
                          <span className="mt-1 block">
                            <Badge tone="warning">Possible duplicate</Badge>
                          </span>
                        ) : null}
                        {waiting && i.action === 'LINK' ? (
                          <span className="mt-1 block">
                            <Badge tone="info">Prepared as: link</Badge>
                          </span>
                        ) : null}
                        {waiting && i.sameAsRow ? (
                          <span className="mt-1 block">
                            <Badge tone="info">Same person as row {i.sameAsRow}</Badge>
                          </span>
                        ) : null}
                      </td>
                      <td className="min-w-40 px-3 py-3 break-words text-muted">
                        {i.fileName} · {i.rowNumber}
                      </td>
                      <td className="min-w-40 px-3 py-3 break-words text-muted">
                        {[i.phone, i.email].filter(Boolean).join(' · ') || '–'}
                      </td>
                      <td className="min-w-32 px-3 py-3 break-words">{i.jobRole ?? '–'}</td>
                      <td className="min-w-36 px-3 py-3">
                        {waiting ? (
                          i.receivedDate ? (
                            formatDate(i.receivedDate)
                          ) : (
                            '–'
                          )
                        ) : (
                          <span className="flex flex-col gap-1">
                            <span>
                              <Badge tone={VERIFICATION_TONE[i.status]}>
                                {i.candidate?.candidateNo ??
                                  TABS.find((t) => t.value === i.status)?.label}
                              </Badge>
                            </span>
                            <span className="text-[13px] text-muted">
                              {i.verifiedBy}
                              {i.verifiedAt ? `, ${formatDateTime(i.verifiedAt)}` : ''}
                            </span>
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <Button
                          size="sm"
                          variant="outline"
                          aria-label={`Open ${i.fullName ?? 'row'} (row ${i.rowNumber} of ${i.fileName})`}
                          onClick={() => setOpen(i)}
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
                {plural(list.data!.total, 'row')} · page {page} of {totalPages}
              </span>
              <span className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => show({ page: String(page - 1) })}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => show({ page: String(page + 1) })}
                >
                  Next
                </Button>
              </span>
            </nav>
          </>
        ) : null}
      </Card>

      {open ? <VerifyPanel key={open.id} item={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

/** Approve or reject the chosen rows; each is decided on its own and reported. */
function BulkBar({ chosen, onFinished }: { chosen: VerificationItem[]; onFinished: () => void }) {
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState<'APPROVE' | 'REJECT' | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  const [results, setResults] = useState<{ done: number; failed: string[] } | null>(null);

  const bulk = useMutation({
    mutationFn: (decision: 'APPROVE' | 'REJECT') =>
      api<BulkResult[]>('/verification/bulk', {
        method: 'POST',
        body: {
          decision,
          rows: chosen.map((c) => ({ id: c.id, version: c.version })),
          ...(reason.trim() ? { remarks: reason.trim() } : {}),
        },
      }),
    onSuccess: async (res) => {
      const name = (id: string) => {
        const c = chosen.find((x) => x.id === id);
        return c ? `${c.fullName ?? '(no name)'} (row ${c.rowNumber} of ${c.fileName})` : id;
      };
      setResults({
        done: res.filter((r) => r.ok).length,
        failed: res.flatMap((r) => (r.ok ? [] : [`${name(r.id)}: ${r.message}`])),
      });
      setAsking(null);
      await queryClient.invalidateQueries({ queryKey: ['verification'] });
    },
  });

  function go() {
    if (asking === 'REJECT' && !reason.trim()) return setError('Please say why');
    setError(undefined);
    bulk.mutate(asking!);
  }

  if (results) {
    return (
      <div className="border-t border-border p-4">
        <Alert
          tone={results.failed.length ? 'warning' : 'info'}
          title={`${plural(results.done, 'row')} decided${results.failed.length ? `, ${results.failed.length} not` : ''}`}
        >
          {results.failed.length ? (
            <ul className="mt-1 flex list-disc flex-col gap-1 pl-5">
              {results.failed.map((f) => (
                <li key={f} className="break-words">
                  {f}
                </li>
              ))}
            </ul>
          ) : null}
          <Button size="sm" variant="outline" className="mt-3" onClick={onFinished}>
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
        <span className="mr-2 font-semibold">{plural(chosen.length, 'row')} chosen</span>
        <Button size="sm" variant="outline" onClick={() => setAsking('APPROVE')}>
          Approve chosen
        </Button>
        <Button size="sm" variant="outline" onClick={() => setAsking('REJECT')}>
          Reject chosen
        </Button>
        <Button size="sm" variant="outline" onClick={onFinished}>
          Clear
        </Button>
      </div>
      {asking ? (
        <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
          <p className="text-sm">
            {asking === 'APPROVE'
              ? `Approve ${plural(chosen.length, 'row')}? Each becomes a new candidate. Rows that may be a person already known, or still have problems, are not approved here: open them one by one.`
              : `Reject ${plural(chosen.length, 'row')}? No candidate is created; the rows are kept with your reason.`}
          </p>
          <Field
            label={asking === 'REJECT' ? 'Reason' : 'Remarks (optional)'}
            required={asking === 'REJECT'}
            error={error}
          >
            {(id, d, invalid) => (
              <Textarea
                id={id}
                rows={2}
                maxLength={2000}
                aria-describedby={d}
                aria-invalid={invalid}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
          {bulk.error ? <Alert tone="danger">{bulk.error.message}</Alert> : null}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant={asking === 'REJECT' ? 'danger' : 'primary'}
              disabled={bulk.isPending}
              onClick={go}
            >
              {bulk.isPending
                ? 'Saving…'
                : `${asking === 'REJECT' ? 'Reject' : 'Approve'} ${plural(chosen.length, 'row')}`}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setAsking(null)}>
              Back
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
