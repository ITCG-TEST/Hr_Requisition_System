/**
 * From referral to recruitment (Module 3, R6): HR chooses the candidate this
 * person is (or a new one) and adds them to the requisition.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  candidateSearchSchema,
  type CandidateOption,
  type HrReferralDetail,
  type MatchedOn,
} from '@hr/shared';
import { api, ApiError } from '../lib/api';
import { formatDateTime, matchText } from '../lib/format';
import { Button } from './ui/button';
import { Alert, Card } from './ui/display';
import { Field, Input } from './ui/form-controls';

export function ReferralRecruitmentPanel({ referral: r }: { referral: HrReferralDetail }) {
  const queryClient = useQueryClient();
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [searchError, setSearchError] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const [otherPerson, setOtherPerson] = useState(false);

  const found = useQuery({
    queryKey: ['candidate-options', search],
    queryFn: () =>
      api<CandidateOption[]>(
        `/referrals/manage/candidate-options?search=${encodeURIComponent(search)}`,
      ),
    enabled: r.canProcess && !r.linkedCandidate && search !== '',
  });

  const act = useMutation({
    mutationFn: ({ action, body }: { action: 'link-candidate' | 'process'; body: object }) =>
      api<HrReferralDetail>(`/referrals/manage/${r.id}/${action}`, {
        method: 'POST',
        body: { ...body, version: r.version },
      }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(['hr-referral', updated.id], updated);
      setConfirming(false);
      setOtherPerson(false);
      setTyped('');
      setSearch('');
      await queryClient.invalidateQueries({ queryKey: ['hr-referrals'] });
    },
    onError: async (err) => {
      // Someone else changed it, or a matching candidate was just added: show the latest.
      if (err instanceof ApiError && err.status === 409) {
        await queryClient.invalidateQueries({ queryKey: ['hr-referral', r.id] });
      }
    },
  });

  if (r.application) {
    return (
      <Card className="flex flex-col gap-2 p-6">
        <h2 className="text-lg font-semibold">Recruitment</h2>
        <p>
          Added to <strong className="whitespace-nowrap">{r.application.requestNo}</strong> as
          candidate <strong className="whitespace-nowrap">{r.application.candidateNo}</strong>
        </p>
        <p className="text-sm text-muted">{formatDateTime(r.application.addedAt)}</p>
      </Card>
    );
  }
  if (!r.canProcess) return null;

  const busy = act.isPending;
  const warned = act.error instanceof ApiError && act.error.code === 'DUPLICATE_WARNING';
  /** A new candidate would be made although one with this phone or email exists. */
  const mustConfirm = !r.linkedCandidate && (r.matches.candidates.length > 0 || warned);
  const requisition = r.linkedRequisition?.name ?? [r.requestNo, r.position].join(' · ');
  // Matches are already listed above the search.
  const others = found.data?.filter((c) => !r.matches.candidates.some((m) => m.id === c.id));
  const link = (candidateId: string | null) =>
    act.mutate({ action: 'link-candidate', body: { candidateId } });

  const row = (c: CandidateOption & { matchedOn?: MatchedOn[] }) => (
    <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <span className="min-w-0 flex-1 basis-40">
        <span className="block font-semibold break-words">
          {c.fullName} · <span className="whitespace-nowrap">{c.candidateNo}</span>
        </span>
        <span className="block text-sm break-words text-muted">
          {[c.phone, c.email].filter(Boolean).join(' · ') || 'No contact details'}
        </span>
        {c.matchedOn ? (
          <span className="block text-sm text-warning-ink">{matchText(c.matchedOn)}</span>
        ) : null}
      </span>
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        aria-label={`Use this candidate: ${c.fullName}, ${c.candidateNo}`}
        onClick={() => link(c.id)}
      >
        Use this candidate
      </Button>
    </li>
  );

  return (
    <Card className="flex flex-col gap-5 border-primary/40 p-6">
      <h2 className="text-lg font-semibold">Recruitment</h2>
      {act.error ? <Alert tone="danger">{act.error.message}</Alert> : null}

      {r.linkedCandidate ? (
        <div className="flex flex-col items-start gap-3">
          <p>
            Linked to candidate{' '}
            <strong className="break-words">
              {r.linkedCandidate.fullName} · {r.linkedCandidate.candidateNo}
            </strong>
          </p>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => link(null)}>
            Remove candidate link
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted">
            Is this person already a candidate? If not, a new candidate is made when you add them to
            recruitment.
          </p>
          {r.matches.candidates.length > 0 ? (
            <ul aria-label="Candidates that match" className="divide-y divide-subtle">
              {r.matches.candidates.map(row)}
            </ul>
          ) : null}
          <form
            role="search"
            className="flex items-start gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const check = candidateSearchSchema.safeParse({ search: typed });
              setSearchError(check.error?.issues[0]?.message);
              setSearch(check.success ? check.data.search : '');
            }}
          >
            <Field label="Find a candidate" error={searchError} className="min-w-0 flex-1">
              {(id, d, invalid) => (
                <Input
                  id={id}
                  maxLength={100}
                  aria-describedby={d}
                  aria-invalid={invalid}
                  placeholder="Name, number, phone or email"
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                />
              )}
            </Field>
            <Button type="submit" variant="outline" className="mt-[26px]">
              Find
            </Button>
          </form>
          {found.isError ? <Alert tone="danger">{found.error.message}</Alert> : null}
          {others ? (
            others.length > 0 ? (
              <ul aria-label="Candidates found" className="divide-y divide-subtle">
                {others.map((c) => row(c))}
              </ul>
            ) : (
              <p className="text-sm text-muted">
                {found.data?.length ? 'No other candidate found.' : 'No candidate found.'}
              </p>
            )
          ) : null}
        </div>
      )}

      <div className="flex flex-col gap-3 border-t border-subtle pt-5">
        {r.processBlocked ? (
          <p className="text-sm text-muted">Not possible yet: {r.processBlocked}</p>
        ) : confirming ? (
          <div className="flex flex-col gap-4 rounded-lg border border-border p-4">
            <p>
              Add <strong>{r.linkedCandidate?.fullName ?? r.candidateName}</strong> to{' '}
              <strong>{requisition}</strong> as{' '}
              {r.linkedCandidate ? r.linkedCandidate.candidateNo : 'a new candidate'}?
            </p>
            <p className="text-sm text-muted">This cannot be undone.</p>
            {mustConfirm ? (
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
            <div className="flex flex-wrap justify-end gap-2.5">
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => setConfirming(false)}
              >
                Go back
              </Button>
              <Button
                size="sm"
                disabled={busy || (mustConfirm && !otherPerson)}
                onClick={() =>
                  act.mutate({
                    action: 'process',
                    body: { confirmNewPerson: mustConfirm && otherPerson },
                  })
                }
              >
                {busy ? 'Saving…' : 'Yes, add'}
              </Button>
            </div>
          </div>
        ) : (
          <Button
            className="self-start"
            size="sm"
            disabled={busy}
            onClick={() => {
              act.reset();
              setOtherPerson(false);
              setConfirming(true);
            }}
          >
            Add to recruitment
          </Button>
        )}
      </div>
    </Card>
  );
}
