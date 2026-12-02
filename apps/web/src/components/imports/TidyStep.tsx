/**
 * Tidying a large old file in one step (D5A): repeats inside the file are one person
 * each, and what cannot be read in a column can be emptied. Both ask first, and the
 * original rows always keep what the file says.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { ImportBatch, ImportField, ImportTidyResult } from '@hr/shared';
import { api } from '../../lib/api';
import { fieldLabel, plural } from '../../lib/import-format';
import { Button } from '../ui/button';
import { Alert, Card } from '../ui/display';
import { Field, Select } from '../ui/form-controls';

type Ask = { kind: 'same' } | { kind: 'clear'; field: ImportField } | null;

export function TidyStep({ batch: b }: { batch: ImportBatch }) {
  const queryClient = useQueryClient();
  const [ask, setAsk] = useState<Ask>(null);
  const [field, setField] = useState<ImportField | ''>('');
  const [done, setDone] = useState<string>();
  const clearable = (Object.entries(b.errorFields) as [ImportField, number][])
    .filter(([f]) => f !== 'fullName')
    .sort((x, y) => y[1] - x[1]);

  const run = useMutation({
    mutationFn: (a: NonNullable<Ask>) =>
      api<ImportTidyResult>(
        `/imports/${b.id}/${a.kind === 'same' ? 'same-person' : 'clear-field'}`,
        {
          method: 'POST',
          body: { version: b.version, ...(a.kind === 'clear' ? { field: a.field } : {}) },
        },
      ),
    onSuccess: async (result, a) => {
      setAsk(null);
      setField('');
      setDone(
        a.kind === 'same'
          ? `${plural(result.rows, 'row')} marked: each group of repeats is now one person.`
          : `${fieldLabel(a.field)}: ${plural(result.rows, 'value')} emptied. The file’s rows still show them.`,
      );
      queryClient.setQueryData(['import', b.id], result.batch);
      await queryClient.invalidateQueries({ queryKey: ['import-rows', b.id] });
      await queryClient.invalidateQueries({ queryKey: ['import-row'] });
    },
  });

  if (b.repeats.open === 0 && clearable.length === 0 && !done) return null;
  const count = ask?.kind === 'clear' ? (b.errorFields[ask.field] ?? 0) : 0;
  return (
    <Card role="region" aria-label="Tidy up this file" className="flex flex-col gap-5 p-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">Tidy up this file</h2>
        <p className="text-sm text-muted">
          For many rows at once. The original rows always keep what the file says.
        </p>
      </div>
      {done ? <Alert tone="info">{done}</Alert> : null}
      {run.error ? <Alert tone="danger">{run.error.message}</Alert> : null}

      {b.repeats.open > 0 ? (
        <section className="flex flex-col gap-2 border-t border-subtle pt-4">
          <h3 className="font-semibold">The same person on several rows</h3>
          <p className="text-sm">
            {plural(b.repeats.people, 'person appears', 'people appear')} on{' '}
            {plural(b.repeats.rows, 'row')} of this file with the same phone or email, and nobody
            else has it. Mark them once: the first row becomes the candidate, the others are added
            to that candidate in verification. Rows you already decided on stay as they are.
          </p>
          <Button
            size="sm"
            variant="outline"
            className="self-start"
            disabled={run.isPending}
            onClick={() => setAsk({ kind: 'same' })}
          >
            Mark {plural(b.repeats.open, 'group')} as the same person
          </Button>
        </section>
      ) : null}

      {clearable.length > 0 ? (
        <section className="flex flex-col gap-2 border-t border-subtle pt-4">
          <h3 className="font-semibold">Values that cannot be read</h3>
          <p className="text-sm">
            Empties every value in one column that cannot be read, so those rows can be imported.
            Correct single rows below instead where it matters.
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Column" className="min-w-0 flex-1 basis-64">
              {(id) => (
                <Select
                  id={id}
                  value={field}
                  onChange={(e) => setField(e.target.value as ImportField | '')}
                >
                  <option value="">Choose…</option>
                  {clearable.map(([f, n]) => (
                    <option key={f} value={f}>
                      {fieldLabel(f)} ({plural(n, 'row')})
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Button
              size="sm"
              variant="outline"
              disabled={!field || run.isPending}
              onClick={() => field && setAsk({ kind: 'clear', field })}
            >
              Empty them
            </Button>
          </div>
        </section>
      ) : null}

      {ask ? (
        <Alert tone="warning" title="Are you sure?">
          <p>
            {ask.kind === 'same'
              ? `${plural(b.repeats.open, 'group')} of repeats will each be one person.`
              : `${fieldLabel(ask.field)} will be emptied in ${plural(count, 'row')}. The file’s rows keep the values.`}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" disabled={run.isPending} onClick={() => run.mutate(ask)}>
              {run.isPending ? 'Working…' : 'Yes, do it'}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setAsk(null)}>
              No
            </Button>
          </div>
        </Alert>
      ) : null}
    </Card>
  );
}
