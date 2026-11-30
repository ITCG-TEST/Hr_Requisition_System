/**
 * Step 2 of an import: which sheet, which row has the headings, and what each column is.
 * Suggestions come from the headings; HR decides. Columns are kept by position, because
 * headings can repeat.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  IMPORT_FIELDS,
  importMappingSchema,
  type ImportBatch,
  type ImportCheckResult,
  type ImportColumns,
  type ImportField,
  type SalaryPeriod,
} from '@hr/shared';
import { api, ApiError } from '../../lib/api';
import { fieldLabel } from '../../lib/import-format';
import { Button } from '../ui/button';
import { Alert, Card, Spinner } from '../ui/display';
import { Field, Input, Select } from '../ui/form-controls';

export function ColumnStep({ batch, onDone }: { batch: ImportBatch; onDone: () => void }) {
  const queryClient = useQueryClient();
  // Only what HR chose: empty means "as suggested" (or as chosen in the last check).
  const [sheet, setSheet] = useState(batch.mapping?.sheet ?? '');
  const [headerRow, setHeaderRow] = useState<number | null>(batch.mapping?.headerRow ?? null);
  const [changed, setChanged] = useState<Record<string, ImportField | ''>>({});
  const [salaryPeriod, setSalaryPeriod] = useState<SalaryPeriod>(
    batch.mapping?.salaryPeriod ?? 'MONTH',
  );
  const [errors, setErrors] = useState<string[]>([]);
  const [askDiscard, setAskDiscard] = useState(false);

  const query = new URLSearchParams({
    ...(sheet ? { sheet } : {}),
    ...(headerRow ? { headerRow: String(headerRow) } : {}),
  });
  const read = useQuery({
    queryKey: ['import-columns', batch.id, query.toString()],
    queryFn: () => api<ImportColumns>(`/imports/${batch.id}/columns?${query}`),
  });

  // The last check's choices for the same sheet and heading row, otherwise the suggestions.
  const data = read.data;
  const saved = batch.mapping;
  const same = data && saved && saved.sheet === data.sheet && saved.headerRow === data.headerRow;
  const columns: Record<string, ImportField | ''> = {
    ...Object.fromEntries(
      (data?.columns ?? []).map((c) => [
        String(c.index),
        (same ? saved.columns[String(c.index)] : c.suggested) ?? '',
      ]),
    ),
    ...changed,
  };

  const check = useMutation({
    mutationFn: (discardRowChanges: boolean) =>
      api<ImportCheckResult>(`/imports/${batch.id}/mapping`, {
        method: 'PUT',
        body: mappingBody(discardRowChanges),
      }),
    onSuccess: async () => {
      setAskDiscard(false);
      await queryClient.invalidateQueries({ queryKey: ['import', batch.id] });
      await queryClient.invalidateQueries({ queryKey: ['import-rows', batch.id] });
      onDone();
    },
    onError: (err) => {
      if (
        err instanceof ApiError &&
        err.status === 409 &&
        /corrected or decided/.test(err.message)
      ) {
        setAskDiscard(true);
      }
    },
  });

  function mappingBody(discardRowChanges: boolean) {
    return {
      version: batch.version,
      sheet: data?.sheet ?? sheet,
      headerRow: data?.headerRow ?? headerRow ?? 1,
      columns: Object.fromEntries(Object.entries(columns).filter(([, f]) => f !== '')),
      salaryPeriod,
      words: batch.mapping?.words ?? {},
      discardRowChanges,
    };
  }
  function submit() {
    check.reset();
    const result = importMappingSchema.safeParse(mappingBody(false));
    if (!result.success) return setErrors(result.error.issues.map((i) => i.message));
    setErrors([]);
    check.mutate(false);
  }
  /** Another sheet or heading row: the suggestions start again. */
  function reread(change: { sheet?: string; headerRow?: number }) {
    setChanged({});
    if (change.sheet !== undefined) {
      setSheet(change.sheet);
      setHeaderRow(null);
    }
    if (change.headerRow !== undefined) setHeaderRow(change.headerRow);
  }

  if (read.isError) {
    return <Alert tone="danger">Could not read the file. {read.error.message}</Alert>;
  }
  return (
    <Card className="flex flex-col gap-5 p-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">Choose the columns</h2>
        <p className="text-sm text-muted">
          Suggestions come from the headings. A column set to “Not used” stays in the original row
          only.
        </p>
      </div>
      {!data ? <Spinner /> : null}
      {data ? (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Sheet">
              {(id) => (
                <Select
                  id={id}
                  value={data.sheet}
                  onChange={(e) => reread({ sheet: e.target.value })}
                >
                  {data.sheets.map((s) => (
                    <option key={s.name} value={s.name}>
                      {s.name} ({s.rows} rows)
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Headings are in row" hint="Rows above it are left out.">
              {(id, d) => (
                <Input
                  id={id}
                  type="number"
                  min={1}
                  max={100}
                  aria-describedby={d}
                  value={headerRow ?? data.headerRow}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (n >= 1 && n <= 100) reread({ headerRow: n });
                  }}
                />
              )}
            </Field>
            <Field label="Salaries in this file are" hint="Stored as written, never converted.">
              {(id, d) => (
                <Select
                  id={id}
                  aria-describedby={d}
                  value={salaryPeriod}
                  onChange={(e) => setSalaryPeriod(e.target.value as SalaryPeriod)}
                >
                  <option value="MONTH">Per month</option>
                  <option value="YEAR">Per year</option>
                </Select>
              )}
            </Field>
          </div>

          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">Columns of the file</caption>
              <thead>
                <tr className="border-b border-border text-[13px] text-muted">
                  {['Column', 'Heading in the file', 'Examples', 'Becomes'].map((h) => (
                    <th key={h} scope="col" className="px-3 py-2.5 font-semibold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.columns.map((c) => (
                  <tr key={c.index} className="border-b border-subtle last:border-0">
                    <td className="px-3 py-2 font-semibold">{c.letter}</td>
                    <td className="min-w-36 px-3 py-2 break-words">
                      {c.header || <span className="text-muted">(no heading)</span>}
                    </td>
                    <td className="min-w-40 px-3 py-2 text-[13px] break-words text-muted">
                      {c.samples.join(' · ') || '–'}
                    </td>
                    <td className="min-w-52 px-3 py-2">
                      <Select
                        aria-label={`Column ${c.letter} (${c.header || 'no heading'}) becomes`}
                        value={columns[String(c.index)] ?? ''}
                        onChange={(e) =>
                          setChanged((now) => ({
                            ...now,
                            [String(c.index)]: e.target.value as ImportField | '',
                          }))
                        }
                      >
                        <option value="">Not used</option>
                        {IMPORT_FIELDS.map((f) => (
                          <option key={f} value={f}>
                            {fieldLabel(f)}
                          </option>
                        ))}
                      </Select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {errors.length ? (
            <Alert tone="danger">
              <ul className="flex flex-col gap-1">
                {errors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </Alert>
          ) : null}
          {check.error && !askDiscard ? <Alert tone="danger">{check.error.message}</Alert> : null}
          {askDiscard ? (
            <Alert tone="warning" title="Rows were already corrected or decided on">
              <p>{check.error?.message}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="danger"
                  disabled={check.isPending}
                  onClick={() => check.mutate(true)}
                >
                  Check again and throw that away
                </Button>
                <Button size="sm" variant="outline" onClick={() => setAskDiscard(false)}>
                  Keep my corrections
                </Button>
              </div>
            </Alert>
          ) : null}
          <Button className="self-start" disabled={check.isPending} onClick={submit}>
            {check.isPending ? 'Checking every row…' : 'Check the rows'}
          </Button>
        </>
      ) : null}
    </Card>
  );
}
