/**
 * One import (Module 2, D5), step by step: choose the columns → words in no list →
 * correct and decide on rows → confirm (or cancel). After confirming, the rows wait for
 * verification; nothing became a candidate yet.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import type { ImportBatch } from '@hr/shared';
import { ColumnStep } from '../components/imports/ColumnStep';
import { RowsStep } from '../components/imports/RowsStep';
import { TidyStep } from '../components/imports/TidyStep';
import { WordsStep } from '../components/imports/WordsStep';
import { Button } from '../components/ui/button';
import { Alert, Badge, Card, Spinner } from '../components/ui/display';
import { Field, Textarea } from '../components/ui/form-controls';
import { api, ApiError, download } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { BATCH_STATUS, plural } from '../lib/import-format';
import { NotFoundPage } from './StatusPages';

export function ImportPage() {
  const { id } = useParams();
  const query = useQuery({
    queryKey: ['import', id],
    queryFn: () => api<ImportBatch>(`/imports/${id}`),
  });
  const [changingColumns, setChangingColumns] = useState(false);
  const file = useMutation({
    mutationFn: (b: ImportBatch) => download(`/imports/${b.id}/file`, b.fileName),
  });

  if (query.isPending) return <Spinner />;
  if (query.isError) {
    if (query.error instanceof ApiError && query.error.status === 404) return <NotFoundPage />;
    return <Alert tone="danger">Could not load this import. {query.error.message}</Alert>;
  }
  const b = query.data;
  const choosing = b.status === 'UPLOADED' || b.status === 'MAPPED' || changingColumns;

  return (
    <div className="flex max-w-6xl flex-col gap-6">
      <Link to="/imports" className="text-sm text-primary underline-offset-4 hover:underline">
        Back to imports
      </Link>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-sm text-muted">
            Uploaded by {b.uploadedBy} · {formatDateTime(b.uploadedAt)}
            {b.confirmedBy && b.confirmedAt
              ? ` · confirmed by ${b.confirmedBy} · ${formatDateTime(b.confirmedAt)}`
              : ''}
          </p>
          <h1 className="text-[28px] font-bold break-words">{b.fileName}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={BATCH_STATUS[b.status].tone}>{BATCH_STATUS[b.status].label}</Badge>
          <Button
            size="sm"
            variant="outline"
            disabled={file.isPending}
            onClick={() => file.mutate(b)}
          >
            <Download aria-hidden />
            Original file
          </Button>
        </div>
      </header>
      {file.error ? <Alert tone="danger">{file.error.message}</Alert> : null}

      {b.sameFileAs.length > 0 && b.status !== 'IMPORTED' ? (
        <Alert tone="warning" title="This exact file was uploaded before">
          {b.sameFileAs.map((s) => (
            <p key={s.id}>
              <Link to={`/imports/${s.id}`} className="underline underline-offset-4">
                {s.fileName}
              </Link>{' '}
              by {s.uploadedBy}, {formatDateTime(s.uploadedAt)}
            </p>
          ))}
        </Alert>
      ) : null}

      {b.status === 'CANCELLED' ? (
        <Alert tone="info" title="This import was cancelled">
          {b.cancelReason ?? 'No reason was given.'} The file and its rows are kept for the record.
        </Alert>
      ) : null}

      {choosing && b.status !== 'CANCELLED' && b.status !== 'IMPORTED' ? (
        <>
          {changingColumns ? (
            <Button
              size="sm"
              variant="outline"
              className="self-start"
              onClick={() => setChangingColumns(false)}
            >
              Back to the rows
            </Button>
          ) : null}
          <ColumnStep batch={b} onDone={() => setChangingColumns(false)} />
        </>
      ) : null}

      {!choosing && (b.status === 'VALIDATED' || b.status === 'IMPORTED') ? (
        <>
          <Summary batch={b} onChangeColumns={() => setChangingColumns(true)} />
          {b.status === 'VALIDATED' ? <WordsStep key={b.version} batch={b} /> : null}
          {b.status === 'VALIDATED' ? <TidyStep batch={b} /> : null}
          <RowsStep batch={b} />
          {b.status === 'VALIDATED' ? <Finish batch={b} /> : null}
        </>
      ) : null}
    </div>
  );
}

function Summary({
  batch: b,
  onChangeColumns,
}: {
  batch: ImportBatch;
  onChangeColumns: () => void;
}) {
  const tiles: [string, number][] =
    b.status === 'IMPORTED'
      ? [
          ['Imported rows', b.importedRows],
          ['Waiting for verification', b.verification.PENDING],
          ['Approved', b.verification.APPROVED],
          ['Linked', b.verification.DUPLICATE_LINKED],
          ['Rejected', b.verification.REJECTED],
        ]
      : [
          ['Rows', b.totalRows],
          ['Ready', b.validRows],
          ['Must be fixed', b.errorRows],
          ['Possible duplicates', b.duplicateRows],
          ['Left out', b.skippedRows],
        ];
  return (
    <section aria-label="Summary" className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-5">
        {tiles.map(([label, value]) => (
          <Card key={label} className="flex flex-col gap-1.5 p-5">
            <span className="text-sm text-muted">{label}</span>
            <span className="text-3xl font-bold tabular-nums">{value}</span>
          </Card>
        ))}
      </div>
      <p className="text-sm text-muted">
        Sheet “{b.sheet}”, headings in row {b.headerRow}
        {b.mapping
          ? ` · salaries per ${b.mapping.salaryPeriod === 'MONTH' ? 'month' : 'year'}`
          : ''}
        {b.status === 'VALIDATED' ? (
          <>
            {' · '}
            <button
              type="button"
              className="text-primary underline underline-offset-4"
              onClick={onChangeColumns}
            >
              change the columns
            </button>
          </>
        ) : null}
      </p>
      {b.status === 'IMPORTED' && b.verification.PENDING > 0 ? (
        <Alert
          tone="info"
          title={`${plural(b.verification.PENDING, 'row waits', 'rows wait')} for verification`}
        >
          No candidate is created until HR verifies each row. Rows can still be corrected here.{' '}
          <Link
            to={`/verification?batch=${b.id}`}
            className="font-semibold text-primary-ink underline underline-offset-4"
          >
            Verify these rows
          </Link>
        </Alert>
      ) : null}
    </section>
  );
}

function Finish({ batch: b }: { batch: ImportBatch }) {
  const queryClient = useQueryClient();
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['import', b.id] });
    await queryClient.invalidateQueries({ queryKey: ['import-rows', b.id] });
    await queryClient.invalidateQueries({ queryKey: ['imports'] });
  };
  const confirm = useMutation({
    mutationFn: () =>
      api<ImportBatch>(`/imports/${b.id}/confirm`, {
        method: 'POST',
        body: { version: b.version },
      }),
    onSuccess: refresh,
    onError: async (err) => {
      if (err instanceof ApiError && err.status === 409) await refresh();
    },
  });
  const cancel = useMutation({
    mutationFn: () =>
      api<ImportBatch>(`/imports/${b.id}/cancel`, {
        method: 'POST',
        body: { version: b.version, ...(reason.trim() ? { reason: reason.trim() } : {}) },
      }),
    onSuccess: refresh,
  });
  const ready = b.errorRows === 0 && b.openDuplicates === 0 && b.totalRows - b.skippedRows > 0;
  return (
    <Card className="flex flex-col gap-4 p-6">
      <h2 className="text-lg font-semibold">Confirm the import</h2>
      <p className="text-sm text-muted">
        {ready
          ? `${plural(b.totalRows - b.skippedRows, 'row')} will wait for verification. No candidate is created yet.`
          : b.errorRows > 0
            ? `${plural(b.errorRows, 'row')} must be fixed or left out first.`
            : b.openDuplicates > 0
              ? `Decide on ${plural(b.openDuplicates, 'possible duplicate')} first: a new person, link to the candidate, or leave out.`
              : 'Every row is left out: there is nothing to import.'}
      </p>
      {confirm.error ? <Alert tone="danger">{confirm.error.message}</Alert> : null}
      {cancel.error ? <Alert tone="danger">{cancel.error.message}</Alert> : null}
      {cancelling ? (
        <div className="flex flex-col gap-3 rounded-lg border border-border p-4">
          <Field
            label="Why is it cancelled?"
            hint="Optional. The file and rows are kept for the record."
          >
            {(id, d) => (
              <Textarea
                id={id}
                rows={2}
                maxLength={500}
                aria-describedby={d}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="danger"
              disabled={cancel.isPending}
              onClick={() => cancel.mutate()}
            >
              {cancel.isPending ? 'Cancelling…' : 'Yes, cancel this import'}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setCancelling(false)}>
              Keep it
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button disabled={!ready || confirm.isPending} onClick={() => confirm.mutate()}>
            {confirm.isPending ? 'Confirming…' : 'Confirm import'}
          </Button>
          <Button variant="outline" onClick={() => setCancelling(true)}>
            Cancel import
          </Button>
        </div>
      )}
    </Card>
  );
}
