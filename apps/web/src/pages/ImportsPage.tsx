/**
 * Recruitment data → Imports (Module 2, D5): upload an old Excel or CSV file, and the
 * history of every import. One import is handled on its own page.
 */
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { Upload } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { ImportBatch, Page } from '@hr/shared';
import { Button } from '../components/ui/button';
import { Alert, Badge, Card, Spinner } from '../components/ui/display';
import { Field } from '../components/ui/form-controls';
import { api, ApiError } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { BATCH_STATUS, plural } from '../lib/import-format';

const PAGE_SIZE = 20;
const MAX_MB = 10;

export function ImportsPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string>();

  const history = useQuery({
    queryKey: ['imports', 'history', page],
    queryFn: () => api<Page<ImportBatch>>(`/imports?page=${page}&pageSize=${PAGE_SIZE}`),
    placeholderData: keepPreviousData,
  });
  const upload = useMutation({
    mutationFn: (chosen: File) => {
      const body = new FormData();
      body.append('file', chosen);
      return api<ImportBatch>('/imports', { method: 'POST', body });
    },
    onSuccess: (batch) => navigate(`/imports/${batch.id}`),
    onError: (err) => {
      if (err instanceof ApiError) setFileError(err.details[0]?.message ?? err.message);
    },
  });

  function choose(chosen: File | null) {
    upload.reset();
    setFile(chosen);
    if (!chosen) return setFileError(undefined);
    if (!/\.(xlsx|csv)$/i.test(chosen.name)) {
      return setFileError('Please choose an Excel (.xlsx) or CSV file');
    }
    if (chosen.size > MAX_MB * 1024 * 1024) return setFileError(`At most ${MAX_MB} MB`);
    setFileError(undefined);
  }

  const totalPages = history.data ? Math.max(1, Math.ceil(history.data.total / PAGE_SIZE)) : 1;
  return (
    <div className="flex max-w-6xl flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] font-bold">Imports</h1>
        <p className="text-[15px] text-muted">
          Old recruitment records from Excel or CSV. Nothing becomes a candidate until HR has
          checked, confirmed and verified it.
        </p>
      </header>

      <Card className="flex flex-col gap-4 p-6">
        <h2 className="text-lg font-semibold">Import a file</h2>
        <form
          className="flex flex-wrap items-start gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!file) return setFileError('Please choose a file');
            if (!fileError) upload.mutate(file);
          }}
        >
          <Field
            label="Excel or CSV file"
            error={fileError}
            hint={`.xlsx or .csv, up to ${MAX_MB} MB. Files with macros and old .xls files are not accepted.`}
            className="min-w-0 flex-1 basis-72"
          >
            {(id, d, bad) => (
              <input
                id={id}
                type="file"
                accept=".xlsx,.csv"
                aria-describedby={d}
                aria-invalid={bad}
                className="w-full rounded-lg border border-border-strong bg-surface p-2 text-sm file:mr-3 file:min-h-10 file:cursor-pointer file:rounded-md file:border-0 file:bg-primary-soft file:px-4 file:font-semibold file:text-primary-ink aria-[invalid=true]:border-danger-ink"
                onChange={(e) => choose(e.target.files?.[0] ?? null)}
              />
            )}
          </Field>
          <Button type="submit" className="sm:mt-[26px]" disabled={upload.isPending}>
            <Upload aria-hidden />
            {upload.isPending ? 'Uploading…' : 'Upload'}
          </Button>
        </form>
      </Card>

      <Card>
        <h2 className="p-4 text-lg font-semibold">History</h2>
        {history.isPending ? (
          <div className="px-4">
            <Spinner />
          </div>
        ) : null}
        {history.isError ? (
          <div className="p-4">
            <Alert tone="danger">Could not load the imports. {history.error.message}</Alert>
          </div>
        ) : null}
        {history.data?.total === 0 ? (
          <p className="border-t border-border p-6 text-muted">No file has been imported yet.</p>
        ) : null}
        {history.data && history.data.items.length > 0 ? (
          <>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-y border-border text-[13px] text-muted">
                    {['File', 'Uploaded', 'Status', 'Rows', 'Problems', 'Verification'].map((h) => (
                      <th key={h} scope="col" className="px-3 py-3 font-semibold">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {history.data.items.map((b) => (
                    <tr key={b.id} className="border-b border-subtle text-sm hover:bg-subtle/60">
                      <td className="min-w-48 px-3 py-3.5">
                        <Link
                          to={`/imports/${b.id}`}
                          className="font-semibold break-words text-primary-ink underline-offset-4 hover:underline"
                        >
                          {b.fileName}
                        </Link>
                      </td>
                      <td className="min-w-36 px-3 py-3.5">
                        {b.uploadedBy}
                        <span className="block text-[13px] text-muted">
                          {formatDateTime(b.uploadedAt)}
                        </span>
                      </td>
                      <td className="px-3 py-3.5">
                        <Badge tone={BATCH_STATUS[b.status].tone}>
                          {BATCH_STATUS[b.status].label}
                        </Badge>
                      </td>
                      <td className="px-3 py-3.5 tabular-nums">
                        {b.totalRows || '–'}
                        {b.skippedRows > 0 ? (
                          <span className="block text-[13px] text-muted">
                            {b.skippedRows} left out
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-3.5 tabular-nums">
                        {b.status === 'VALIDATED' ? b.errorRows : '–'}
                      </td>
                      <td className="min-w-40 px-3 py-3.5 text-[13px]">
                        {b.status === 'IMPORTED'
                          ? `${b.verification.PENDING} waiting · ${b.verification.APPROVED + b.verification.DUPLICATE_LINKED} done · ${b.verification.REJECTED} rejected`
                          : '–'}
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
                {plural(history.data.total, 'import')} · page {page} of {totalPages}
              </span>
              <span className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setParams({ page: String(page - 1) })}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => setParams({ page: String(page + 1) })}
                >
                  Next
                </Button>
              </span>
            </nav>
          </>
        ) : null}
      </Card>
    </div>
  );
}
