/**
 * One row waiting for verification (Module 2, D6): what the old file says, who it may be,
 * and HR's decision. Approve creates a new candidate; link adds the old application to an
 * existing candidate; reject needs a reason. Decided rows show who decided and when.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import {
  verifyDecisionSchema,
  type CopyableField,
  type ImportRowDetail,
  type VerificationItem,
  type VerificationStatus,
  type VerifyDecision,
  type VerifyDecisionInput,
  type WordField,
  type WordOption,
} from '@hr/shared';
import { api, ApiError } from '../../lib/api';
import { formatDateTime, matchText } from '../../lib/format';
import {
  copyChoices,
  fieldLabel,
  rowFacts,
  VERIFICATION_LABEL,
  VERIFICATION_TONE,
} from '../../lib/import-format';
import { Button } from '../ui/button';
import { Alert, Badge, Card, Spinner } from '../ui/display';
import { Field, Textarea } from '../ui/form-controls';

const KIND = { candidate: 'Candidate', referral: 'Referral', import: 'Imported row' } as const;
type Options = Record<WordField, WordOption[]>;

export function VerifyPanel({ item, onClose }: { item: VerificationItem; onClose: () => void }) {
  const [done, setDone] = useState<string>();
  const row = useQuery({
    queryKey: ['verification-row', item.id],
    queryFn: () => api<ImportRowDetail>(`/verification/${item.id}`),
  });
  const options = useQuery({
    queryKey: ['import-options'],
    queryFn: () => api<Options>('/imports/options'),
  });
  const word = (field: WordField, value: string | null) =>
    value === null
      ? null
      : (options.data?.[field].find((o) => o.value === value)?.label ??
        (field === 'source' || field === 'domain' || field === 'experienceBand' ? null : value));

  const r = row.data;
  return (
    <Card
      role="region"
      aria-label="Row to verify"
      className="flex flex-col gap-5 border-primary/40 p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-lg font-semibold break-words">{item.fullName ?? '(no name)'}</h2>
          <p className="text-sm break-words text-muted">
            Row {item.rowNumber} of{' '}
            <Link
              to={`/imports/${item.batchId}`}
              className="text-primary-ink underline underline-offset-4"
            >
              {item.fileName}
            </Link>
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={onClose}>
          Close
        </Button>
      </div>
      {done ? (
        <Alert tone="info" title="Done">
          {done}
        </Alert>
      ) : null}
      {row.isPending || options.isPending ? <Spinner /> : null}
      {row.isError ? (
        <Alert tone="danger">Could not load this row. {row.error.message}</Alert>
      ) : null}
      {r && options.data ? (
        <>
          <Status row={r} />
          <Problems row={r} batchId={item.batchId} />
          <section aria-labelledby={`facts-${r.id}`} className="flex flex-col gap-2">
            <h3 id={`facts-${r.id}`} className="font-semibold">
              What the file says
            </h3>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              {rowFacts(r.mapped, word).map(([label, text]) => (
                <div key={label} className="min-w-0">
                  <dt className="text-[13px] text-muted">{label}</dt>
                  <dd className="break-words">{text}</dd>
                </div>
              ))}
            </dl>
          </section>
          {r.verification.status === 'PENDING' ? (
            // Starts fresh when the row changes (corrected or decided elsewhere).
            <Decide key={`${r.id}-${r.version}`} row={r} word={word} onDone={setDone} />
          ) : (
            <Matches row={r} />
          )}
        </>
      ) : null}
    </Card>
  );
}

function Status({ row }: { row: ImportRowDetail }) {
  const v = row.verification;
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm">
      <Badge tone={VERIFICATION_TONE[v.status]}>{VERIFICATION_LABEL[v.status]}</Badge>
      {row.possibleDuplicate && v.status === 'PENDING' ? (
        <Badge tone="warning">Possible duplicate</Badge>
      ) : null}
      {v.by && v.at ? (
        <span className="text-muted">
          by {v.by}, {formatDateTime(v.at)}
        </span>
      ) : null}
      {v.candidate ? (
        <span className="break-words">
          · {v.candidate.candidateNo}: {v.candidate.fullName}
        </span>
      ) : null}
      {v.remarks ? <span className="basis-full break-words">“{v.remarks}”</span> : null}
    </p>
  );
}

function Problems({ row, batchId }: { row: ImportRowDetail; batchId: string }) {
  if (row.issues.length === 0) return null;
  const errors = row.issues.some((i) => i.severity === 'error');
  return (
    <section aria-labelledby={`problems-${row.id}`} className="flex flex-col gap-2">
      <h3 id={`problems-${row.id}`} className="font-semibold">
        Problems
      </h3>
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
      {errors && row.verification.status === 'PENDING' ? (
        <p className="text-sm">
          Approving or linking needs the problems corrected first:{' '}
          <Link
            to={`/imports/${batchId}`}
            className="text-primary-ink underline underline-offset-4"
          >
            correct the row on its import page
          </Link>
          . Rejecting is possible now.
        </p>
      ) : null}
    </section>
  );
}

function Matches({
  row,
  choose,
}: {
  row: ImportRowDetail;
  choose?: { chosen: string; onChoose: (id: string) => void };
}) {
  if (row.matches.length === 0) return null;
  return (
    <section className="flex flex-col gap-2 border-t border-subtle pt-4">
      <h3 className="font-semibold">Possibly the same person</h3>
      <ul className="flex flex-col divide-y divide-subtle text-sm">
        {row.matches.map((m) => (
          <li
            key={`${m.kind}-${m.id}`}
            className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2.5"
          >
            {choose && m.kind === 'candidate' ? (
              <input
                type="radio"
                name={`link-${row.id}`}
                id={`link-${row.id}-${m.id}`}
                className="mt-1 size-4 shrink-0 accent-primary"
                checked={choose.chosen === m.id}
                onChange={() => choose.onChoose(m.id)}
              />
            ) : null}
            <label htmlFor={`link-${row.id}-${m.id}`} className="min-w-0 flex-1 basis-56">
              <span className="block font-semibold break-words">
                {KIND[m.kind]} {m.reference}: {m.name}
              </span>
              <span className="block break-words text-muted">
                {[m.phone, m.email].filter(Boolean).join(' · ')}
                {m.status ? ` · ${m.status.toLowerCase().replaceAll('_', ' ')}` : ''}
              </span>
              <span className="block text-warning-ink">{matchText(m.matchedOn)}</span>
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}

const DECISIONS: { value: VerifyDecision; label: string; hint: string }[] = [
  { value: 'APPROVE', label: 'Approve', hint: 'A new candidate is created from this row.' },
  {
    value: 'LINK',
    label: 'Link to an existing candidate',
    hint: 'The old application is added to that candidate.',
  },
  { value: 'REJECT', label: 'Reject', hint: 'No candidate; the row is kept with your reason.' },
];
const DONE_TEXT: Record<Exclude<VerificationStatus, 'PENDING'>, (no: string | null) => string> = {
  APPROVED: (no) => `Approved: candidate ${no} was created.`,
  DUPLICATE_LINKED: (no) => `Linked to candidate ${no}.`,
  REJECTED: () => 'Rejected.',
};

function Decide({
  row,
  word,
  onDone,
}: {
  row: ImportRowDetail;
  word: (field: WordField, value: string | null) => string | null;
  onDone: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const candidates = row.matches.filter((m) => m.kind === 'candidate');
  const hasErrors = row.issues.some((i) => i.severity === 'error');
  // HR's choice when preparing the import is the starting point.
  const prepared = row.action === 'LINK' ? row.linkCandidate?.id : undefined;
  // "Same person as row N": approving adds this row to that row's candidate.
  const sameAs = row.sameAs;
  const [decision, setDecision] = useState<VerifyDecision | null>(
    hasErrors ? null : prepared ? 'LINK' : candidates.length && !sameAs ? null : 'APPROVE',
  );
  const [candidateId, setCandidateId] = useState(
    prepared ?? (candidates.length === 1 ? candidates[0]!.id : ''),
  );
  const [otherPerson, setOtherPerson] = useState(false);
  const [copy, setCopy] = useState<CopyableField[]>([]);
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState<string>();

  const decide = useMutation({
    mutationFn: (body: VerifyDecisionInput) =>
      api<{ status: Exclude<VerificationStatus, 'PENDING'>; candidateNo: string | null }>(
        `/verification/${row.id}`,
        { method: 'POST', body },
      ),
    onSuccess: async (result) => {
      onDone(DONE_TEXT[result.status](result.candidateNo));
      await queryClient.invalidateQueries({ queryKey: ['verification'] });
      await queryClient.invalidateQueries({ queryKey: ['verification-row', row.id] });
    },
    onError: async (err) => {
      if (err instanceof ApiError && err.status === 409 && err.code !== 'DUPLICATE_WARNING') {
        await queryClient.invalidateQueries({ queryKey: ['verification-row', row.id] });
        await queryClient.invalidateQueries({ queryKey: ['verification'] });
      }
    },
  });
  // The server found a candidate with the same phone or email after all.
  const warned = decide.error instanceof ApiError && decide.error.code === 'DUPLICATE_WARNING';
  const askOtherPerson = decision === 'APPROVE' && !sameAs && (candidates.length > 0 || warned);

  function submit() {
    decide.reset();
    if (!decision) return setError('Choose approve, link or reject');
    if (askOtherPerson && !otherPerson) {
      return setError('Tick that this is a different person, or link to the candidate instead.');
    }
    const body: VerifyDecisionInput = {
      version: row.version,
      decision,
      ...(decision === 'LINK' ? { candidateId: candidateId || undefined, copyEmpty: copy } : {}),
      ...(decision === 'APPROVE' ? { confirmNewPerson: otherPerson } : {}),
      ...(remarks.trim() ? { remarks: remarks.trim() } : {}),
    };
    const check = verifyDecisionSchema.safeParse(body);
    if (!check.success) return setError(check.error.issues[0]?.message);
    setError(undefined);
    decide.mutate(body);
  }

  const choices = copyChoices(row.mapped, word);
  return (
    <>
      <Matches
        row={row}
        choose={decision === 'LINK' ? { chosen: candidateId, onChoose: setCandidateId } : undefined}
      />
      <section className="flex flex-col gap-4 border-t border-subtle pt-4">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 font-semibold">Decision</legend>
          {DECISIONS.map((d) => {
            const off =
              (d.value !== 'REJECT' && hasErrors) || (d.value === 'LINK' && !candidates.length);
            return (
              <label
                key={d.value}
                className={`flex items-start gap-2.5 text-sm ${off ? 'text-muted' : ''}`}
              >
                <input
                  type="radio"
                  name={`decision-${row.id}`}
                  className="mt-0.5 size-4 shrink-0 accent-primary"
                  disabled={off}
                  checked={decision === d.value}
                  onChange={() => {
                    setDecision(d.value);
                    setError(undefined);
                    decide.reset();
                  }}
                />
                <span>
                  <span className="font-semibold">{d.label}</span>
                  <span className="block text-muted">
                    {d.value === 'APPROVE' && sameAs
                      ? `Same person as row ${sameAs.rowNumber}: added to the candidate made from that row.`
                      : d.value === 'LINK' && !candidates.length
                        ? 'No candidate has the same phone or email.'
                        : d.hint}
                  </span>
                </span>
              </label>
            );
          })}
        </fieldset>

        {askOtherPerson ? (
          <label className="flex items-start gap-2.5 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-primary"
              checked={otherPerson}
              onChange={(e) => setOtherPerson(e.target.checked)}
            />
            A candidate has the same phone or email. I checked: this is a different person.
          </label>
        ) : null}

        {decision === 'LINK' && choices.length > 0 ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-semibold">
              Also fill in, only where the candidate has nothing
            </legend>
            <p className="text-[13px] text-muted">
              What the candidate already has is never changed.
            </p>
            {choices.map((c) => (
              <label key={c.field} className="flex items-start gap-2.5 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 shrink-0 accent-primary"
                  checked={copy.includes(c.field)}
                  onChange={(e) =>
                    setCopy((now) =>
                      e.target.checked ? [...now, c.field] : now.filter((f) => f !== c.field),
                    )
                  }
                />
                <span className="min-w-0 break-words">
                  <span className="font-semibold">{c.label}:</span> {c.value}
                </span>
              </label>
            ))}
          </fieldset>
        ) : null}

        {decision ? (
          <Field
            label={decision === 'REJECT' ? 'Reason' : 'Remarks (optional)'}
            required={decision === 'REJECT'}
          >
            {(id) => (
              <Textarea
                id={id}
                rows={2}
                maxLength={2000}
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
              />
            )}
          </Field>
        ) : null}

        {error ? <Alert tone="danger">{error}</Alert> : null}
        {decide.error && !error ? <Alert tone="danger">{decide.error.message}</Alert> : null}
        <Button
          className="self-start"
          variant={decision === 'REJECT' ? 'danger' : 'primary'}
          disabled={decide.isPending || !decision}
          onClick={submit}
        >
          {decide.isPending
            ? 'Saving…'
            : decision === 'REJECT'
              ? 'Reject row'
              : decision === 'LINK'
                ? 'Link row'
                : 'Approve row'}
        </Button>
      </section>
    </>
  );
}
