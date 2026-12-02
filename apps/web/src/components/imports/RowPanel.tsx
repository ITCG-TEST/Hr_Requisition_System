/**
 * One row of an import: its problems, the original row, corrections, possible duplicates,
 * and HR's choice (new person, link to a candidate, leave out). After confirming, only
 * corrections are possible while the row waits for verification.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  IMPORT_FIELDS,
  importRowChangeSchema,
  type ImportBatch,
  type ImportField,
  type ImportRowChange,
  type ImportRowDetail,
} from '@hr/shared';
import { api, ApiError } from '../../lib/api';
import { matchText } from '../../lib/format';
import {
  ACTION_LABEL,
  fieldLabel,
  originalValue,
  VERIFICATION_LABEL,
} from '../../lib/import-format';
import { Button } from '../ui/button';
import { Alert, Badge, Card, Spinner } from '../ui/display';
import { Field, Input, Select } from '../ui/form-controls';

const KIND = { candidate: 'Candidate', referral: 'Referral', import: 'Imported row' } as const;

export function RowPanel({
  batch,
  rowId,
  onClose,
}: {
  batch: ImportBatch;
  rowId: string;
  onClose: () => void;
}) {
  const query = useQuery({
    queryKey: ['import-row', rowId],
    queryFn: () => api<ImportRowDetail>(`/imports/${batch.id}/rows/${rowId}`),
  });
  return (
    <Card
      role="region"
      aria-label="Row details"
      className="flex flex-col gap-5 border-primary/40 p-6"
    >
      {query.isPending ? <Spinner /> : null}
      {query.isError ? (
        <Alert tone="danger">Could not load this row. {query.error.message}</Alert>
      ) : null}
      {query.data ? (
        // Starts fresh when the row changes (another version after saving).
        <RowEditor
          key={`${query.data.id}-${query.data.version}`}
          batch={batch}
          row={query.data}
          onClose={onClose}
        />
      ) : null}
    </Card>
  );
}

function RowEditor({
  batch,
  row,
  onClose,
}: {
  batch: ImportBatch;
  row: ImportRowDetail;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const columns = batch.mapping?.columns ?? {};
  const open = batch.status === 'VALIDATED';
  const canCorrect = open || (batch.status === 'IMPORTED' && row.verification.status === 'PENDING');
  const valueOf = (f: ImportField) =>
    f in row.corrections ? (row.corrections[f] ?? '') : originalValue(row, columns, f);

  // Fields with a problem, and any corrected before, are shown for editing.
  const startFields = [
    ...new Set([
      ...row.issues.map((i) => i.field),
      ...(Object.keys(row.corrections) as ImportField[]),
    ]),
  ];
  const [fields, setFields] = useState<ImportField[]>(startFields);
  const [values, setValues] = useState<Partial<Record<ImportField, string>>>(() =>
    Object.fromEntries(startFields.map((f) => [f, valueOf(f)])),
  );
  const [extra, setExtra] = useState('');
  const [error, setError] = useState<string>();

  const save = useMutation({
    mutationFn: (change: Omit<ImportRowChange, 'version'>) =>
      api<ImportRowDetail>(`/imports/${batch.id}/rows/${row.id}`, {
        method: 'PATCH',
        body: { ...change, version: row.version },
      }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(['import-row', row.id], updated);
      await queryClient.invalidateQueries({ queryKey: ['import', batch.id] });
      await queryClient.invalidateQueries({ queryKey: ['import-rows', batch.id] });
    },
    onError: async (err) => {
      if (err instanceof ApiError && err.status === 409) {
        await queryClient.invalidateQueries({ queryKey: ['import-row', row.id] });
      }
    },
  });

  function send(change: Omit<ImportRowChange, 'version'>) {
    save.reset();
    const check = importRowChangeSchema.safeParse({ ...change, version: row.version });
    if (!check.success) return setError(check.error.issues[0]?.message);
    setError(undefined);
    save.mutate(change);
  }
  function saveCorrections() {
    const corrections: Partial<Record<ImportField, string | null>> = { ...row.corrections };
    for (const f of fields) {
      const value = (values[f] ?? '').trim();
      // Back to what the file says: no correction needed.
      if (value === originalValue(row, columns, f).trim()) delete corrections[f];
      else corrections[f] = value === '' ? null : value;
    }
    send({ corrections });
  }

  const name = row.mapped.fullName ?? '(no name)';
  const candidates = row.matches.filter((m) => m.kind === 'candidate');
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-lg font-semibold break-words">
            Row {row.rowNumber}: {name}
          </h2>
          <p className="flex flex-wrap gap-2">
            <Badge tone={row.action === 'SKIP' ? 'neutral' : 'info'}>
              {row.action === 'LINK' && row.linkCandidate
                ? `Link to ${row.linkCandidate.candidateNo}`
                : row.sameAs
                  ? `Same person as row ${row.sameAs.rowNumber}`
                  : ACTION_LABEL[row.action]}
            </Badge>
            {batch.status === 'IMPORTED' ? (
              <Badge>{VERIFICATION_LABEL[row.verification.status]}</Badge>
            ) : null}
            {row.possibleDuplicate ? <Badge tone="warning">Possible duplicate</Badge> : null}
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={onClose}>
          Close
        </Button>
      </div>

      {save.error ? <Alert tone="danger">{save.error.message}</Alert> : null}
      {error ? <Alert tone="danger">{error}</Alert> : null}

      <section aria-labelledby={`problems-${row.id}`} className="flex flex-col gap-2">
        <h3 id={`problems-${row.id}`} className="font-semibold">
          {row.issues.length ? 'Problems' : 'No problems'}
        </h3>
        {row.issues.length ? (
          <ul className="flex flex-col gap-1.5 text-sm">
            {row.issues.map((i, n) => (
              <li key={n} className="flex flex-wrap gap-2">
                <Badge tone={i.severity === 'error' ? 'danger' : 'warning'}>
                  {i.severity === 'error' ? 'Must be fixed' : 'Please look'}
                </Badge>
                <span className="min-w-0 break-words">
                  <strong>{fieldLabel(i.field)}:</strong> {i.message}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      {canCorrect ? (
        <section className="flex flex-col gap-3 border-t border-subtle pt-4">
          <h3 className="font-semibold">Corrections</h3>
          <p className="text-sm text-muted">
            The original row stays as it was. Leave a box empty to empty the field.
          </p>
          {fields.map((f) => (
            <Field
              key={f}
              label={fieldLabel(f)}
              hint={`In the file: ${originalValue(row, columns, f) || '(empty)'}`}
            >
              {(id, d) => (
                <Input
                  id={id}
                  maxLength={2000}
                  aria-describedby={d}
                  value={values[f] ?? ''}
                  onChange={(e) => setValues((now) => ({ ...now, [f]: e.target.value }))}
                />
              )}
            </Field>
          ))}
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Correct another field" className="min-w-0 flex-1 basis-56">
              {(id) => (
                <Select id={id} value={extra} onChange={(e) => setExtra(e.target.value)}>
                  <option value="">Choose…</option>
                  {IMPORT_FIELDS.filter((f) => !fields.includes(f)).map((f) => (
                    <option key={f} value={f}>
                      {fieldLabel(f)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Button
              size="sm"
              variant="outline"
              disabled={!extra}
              onClick={() => {
                const f = extra as ImportField;
                setFields((now) => [...now, f]);
                setValues((now) => ({ ...now, [f]: valueOf(f) }));
                setExtra('');
              }}
            >
              Add
            </Button>
          </div>
          <Button
            className="self-start"
            size="sm"
            disabled={save.isPending || fields.length === 0}
            onClick={saveCorrections}
          >
            {save.isPending ? 'Saving…' : 'Save corrections'}
          </Button>
        </section>
      ) : null}

      {row.matches.length > 0 ? (
        <section className="flex flex-col gap-2 border-t border-subtle pt-4">
          <h3 className="font-semibold">Possibly the same person</h3>
          <ul className="flex flex-col divide-y divide-subtle text-sm">
            {row.matches.map((m) => (
              <li
                key={`${m.kind}-${m.id}`}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5"
              >
                <span className="min-w-0 flex-1 basis-56">
                  <span className="block font-semibold break-words">
                    {KIND[m.kind]} {m.reference}: {m.name}
                  </span>
                  <span className="block break-words text-muted">
                    {[m.phone, m.email].filter(Boolean).join(' · ')}
                    {m.status ? ` · ${m.status.toLowerCase().replaceAll('_', ' ')}` : ''}
                  </span>
                  <span className="block text-warning-ink">{matchText(m.matchedOn)}</span>
                </span>
                {open && m.kind === 'candidate' ? (
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={
                      row.action === 'LINK' && row.linkCandidate?.id === m.id
                        ? `Linked to candidate ${m.reference}`
                        : `Link to candidate ${m.reference}`
                    }
                    disabled={
                      save.isPending || (row.action === 'LINK' && row.linkCandidate?.id === m.id)
                    }
                    onClick={() => send({ action: 'LINK', linkCandidateId: m.id })}
                  >
                    {row.action === 'LINK' && row.linkCandidate?.id === m.id
                      ? 'Linked'
                      : 'Link to this candidate'}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          {candidates.length === 0 && open ? (
            <p className="text-[13px] text-muted">Only candidates can be linked to.</p>
          ) : null}
        </section>
      ) : null}

      {open ? (
        <section className="flex flex-col gap-2 border-t border-subtle pt-4">
          <h3 className="font-semibold">Decision</h3>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant={row.action === 'CREATE' && row.decided ? 'primary' : 'outline'}
              disabled={save.isPending}
              onClick={() => send({ action: 'CREATE' })}
            >
              {row.possibleDuplicate ? 'A different person: new' : 'New person'}
            </Button>
            {row.action === 'SKIP' ? (
              <Button
                size="sm"
                variant="outline"
                disabled={save.isPending}
                onClick={() => send({ action: 'CREATE' })}
              >
                Take back into the import
              </Button>
            ) : (
              <Button
                size="sm"
                variant="danger"
                disabled={save.isPending}
                onClick={() => send({ action: 'SKIP' })}
              >
                Leave out
              </Button>
            )}
          </div>
        </section>
      ) : null}

      <details className="border-t border-subtle pt-4">
        <summary className="cursor-pointer font-semibold">The row as it is in the file</summary>
        <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          {row.source.map((c) => (
            <div key={c.column} className="min-w-0">
              <dt className="text-[13px] text-muted">
                {c.column} · {c.header || '(no heading)'}
              </dt>
              <dd className="break-words">
                {typeof c.value === 'object' && c.value !== null ? c.value.date : String(c.value)}
              </dd>
            </div>
          ))}
        </dl>
      </details>
    </>
  );
}
