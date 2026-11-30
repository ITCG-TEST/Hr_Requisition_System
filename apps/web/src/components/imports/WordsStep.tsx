/**
 * Words in the file that are in no list: HR chooses once what each means, then every row
 * is checked again. A choice made in an earlier file is filled in, but HR still confirms.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  normalizeWord,
  type ImportBatch,
  type ImportCheckResult,
  type WordField,
  type WordOption,
} from '@hr/shared';
import { api, ApiError } from '../../lib/api';
import { plural, WORD_FIELD_LABEL } from '../../lib/import-format';
import { Button } from '../ui/button';
import { Alert, Card } from '../ui/display';
import { Select } from '../ui/form-controls';

const EMPTY = '__empty__';
const key = (field: WordField, word: string) => `${field}:${normalizeWord(word)}`;

export function WordsStep({ batch }: { batch: ImportBatch }) {
  const queryClient = useQueryClient();
  const words = batch.mapping?.unknownWords ?? [];
  const options = useQuery({
    queryKey: ['import-options'],
    queryFn: () => api<Record<WordField, WordOption[]>>('/imports/options'),
  });
  const [chosen, setChosen] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      words.flatMap((w) =>
        w.remembered === undefined
          ? []
          : [[key(w.field, w.word), w.remembered === null ? EMPTY : w.remembered]],
      ),
    ),
  );
  const [askDiscard, setAskDiscard] = useState(false);

  const save = useMutation({
    mutationFn: (discardRowChanges: boolean) => {
      const mapping = batch.mapping!;
      const next = structuredClone(mapping.words);
      for (const w of words) {
        const value = chosen[key(w.field, w.word)];
        if (value === undefined || value === '') continue;
        next[w.field] = { ...next[w.field], [w.word]: value === EMPTY ? null : value };
      }
      return api<ImportCheckResult>(`/imports/${batch.id}/mapping`, {
        method: 'PUT',
        body: {
          version: batch.version,
          sheet: mapping.sheet,
          headerRow: mapping.headerRow,
          columns: mapping.columns,
          salaryPeriod: mapping.salaryPeriod,
          words: next,
          discardRowChanges,
        },
      });
    },
    onSuccess: async () => {
      setAskDiscard(false);
      await queryClient.invalidateQueries({ queryKey: ['import', batch.id] });
      await queryClient.invalidateQueries({ queryKey: ['import-rows', batch.id] });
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

  if (words.length === 0) return null;
  // The dropdowns are shown once their options are here, so earlier choices show at once.
  if (!options.data) {
    return options.isError ? (
      <Alert tone="danger">Could not load the lists. {options.error.message}</Alert>
    ) : null;
  }
  const decided = words.filter((w) => chosen[key(w.field, w.word)]).length;
  return (
    <Card className="flex flex-col gap-4 p-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">Words that are in no list</h2>
        <p className="text-sm text-muted">
          Choose what each one means. Every row with that word is then checked again. New options
          can be added under Settings → Lists.
        </p>
      </div>
      <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-border">
        {words.map((w) => {
          const k = key(w.field, w.word);
          return (
            <li key={k} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
              <span className="min-w-0 flex-1 basis-56">
                <span className="block font-semibold break-words">“{w.word}”</span>
                <span className="block text-[13px] text-muted">
                  {WORD_FIELD_LABEL[w.field]} · {plural(w.rows, 'row')}
                  {w.remembered !== undefined ? ' · chosen in an earlier file' : ''}
                </span>
              </span>
              <Select
                aria-label={`What “${w.word}” means (${WORD_FIELD_LABEL[w.field]})`}
                className="w-full sm:w-64"
                value={chosen[k] ?? ''}
                onChange={(e) => setChosen((now) => ({ ...now, [k]: e.target.value }))}
              >
                <option value="">Choose…</option>
                {options.data[w.field].map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
                <option value={EMPTY}>Leave it empty</option>
              </Select>
            </li>
          );
        })}
      </ul>
      {save.error && !askDiscard ? <Alert tone="danger">{save.error.message}</Alert> : null}
      {askDiscard ? (
        <Alert tone="warning" title="Rows were already corrected or decided on">
          <p>{save.error?.message}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="danger"
              disabled={save.isPending}
              onClick={() => save.mutate(true)}
            >
              Check again and throw that away
            </Button>
            <Button size="sm" variant="outline" onClick={() => setAskDiscard(false)}>
              Keep my corrections
            </Button>
          </div>
        </Alert>
      ) : null}
      <Button
        className="self-start"
        disabled={decided === 0 || save.isPending}
        onClick={() => {
          save.reset();
          save.mutate(false);
        }}
      >
        {save.isPending
          ? 'Checking every row…'
          : `Use ${plural(decided, 'choice')} and check again`}
      </Button>
    </Card>
  );
}
