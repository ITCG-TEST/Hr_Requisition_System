/**
 * Reports (R1, D-050): totals for a period, for HR. Filters (period, department, old
 * records) sit in one row above everything and scope every number on the page; they live
 * in the address bar. Bars are one colour (teal) on a mint track, with the number always
 * written next to them, so nothing depends on colour or hovering. Excel: one sheet per part.
 */
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { Briefcase, CalendarClock, FileText, UserCheck, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import {
  FUNNEL_STAGE_LABEL,
  FUNNEL_STAGES,
  REQUISITION_STAGE_LABEL,
  REQUISITION_STAGES,
  reportQuerySchema,
  type DaysSummary,
  type ReportSummary,
} from '@hr/shared';
import { useAuth } from '../auth/AuthProvider';
import { Button } from '../components/ui/button';
import { Alert, Card, Spinner } from '../components/ui/display';
import { Field, Input, Select } from '../components/ui/form-controls';
import { api, download } from '../lib/api';
import { formatDate } from '../lib/format';
import { cn } from '../lib/utils';

type Key = 'from' | 'to' | 'departmentId' | 'old';
type Changes = Partial<Record<Key, string | undefined>>;

const number = (n: number) => n.toLocaleString('en-IN');
const percent = (part: number, whole: number) =>
  whole ? `${Math.round((part / whole) * 1000) / 10}%` : '–';
const daysText = (n: number | null) => (n === null ? '–' : `${n} day${n === 1 ? '' : 's'}`);

/** Today and the start of periods, by the company's (India's) calendar. */
function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}
export function periodPresets(now = today()) {
  const [y, m] = now.split('-').map(Number) as [number, number];
  const monthStart = (year: number, month: number) => {
    const d = new Date(Date.UTC(year, month - 1, 1));
    return d.toISOString().slice(0, 10);
  };
  return [
    { key: 'month', label: 'This month', from: monthStart(y, m), to: now },
    { key: '3months', label: 'Last 3 months', from: monthStart(y, m - 2), to: now },
    { key: 'year', label: 'This year', from: `${y}-01-01`, to: now },
    { key: 'lastyear', label: 'Last year', from: `${y - 1}-01-01`, to: `${y - 1}-12-31` },
    { key: 'all', label: 'All time', from: '', to: '' },
  ];
}

export function ReportsPage() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const presets = periodPresets();
  const year = presets.find((p) => p.key === 'year')!;
  // Nothing chosen yet: this year. "All time" is written as from= (empty) in the address.
  const raw = Object.fromEntries([...params]);
  const chosen = params.has('from') || params.has('to');
  const parsed = reportQuerySchema.safeParse(
    chosen ? raw : { ...raw, from: year.from, to: year.to },
  );
  // A mistyped address (e.g. the end before the start): the dates stay as typed, the
  // problem is shown, and nothing is loaded until it is put right.
  const problem = parsed.success ? null : (parsed.error.issues[0]?.message ?? 'Check the filters');
  const query = parsed.success ? parsed.data : null;

  const values: Record<Key, string> = query
    ? {
        from: query.from ?? '',
        to: query.to ?? '',
        departmentId: query.departmentId ?? '',
        old: query.old ? '' : 'false',
      }
    : {
        from: raw['from'] ?? '',
        to: raw['to'] ?? '',
        departmentId: '',
        old: raw['old'] === 'false' ? 'false' : '',
      };
  const toParams = (changes: Changes) => {
    const all = { ...values, ...changes };
    const next = new URLSearchParams();
    next.set('from', all.from ?? '');
    next.set('to', all.to ?? '');
    if (all.departmentId) next.set('departmentId', all.departmentId);
    if (all.old === 'false') next.set('old', 'false');
    return next;
  };
  const apply = (changes: Changes) => setParams(toParams(changes));
  const apiParams = toParams({});
  const preset = presets.find((p) => p.from === values.from && p.to === values.to)?.key ?? '';

  const report = useQuery({
    queryKey: ['reports', apiParams.toString()],
    queryFn: () => api<ReportSummary>(`/reports?${apiParams}`),
    placeholderData: keepPreviousData,
    enabled: !problem,
  });
  const exported = useMutation({
    mutationFn: () => download(`/reports/export?${apiParams}`, 'recruitment_report.xlsx'),
  });
  const r = problem ? undefined : report.data;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-[28px] font-bold">Reports</h1>
          <p className="text-[15px] text-muted">
            Requisitions, applications, hiring and referrals for a period. Totals only.
          </p>
        </div>
        {can('report.export') ? (
          <Button
            variant="outline"
            disabled={exported.isPending || !r}
            onClick={() => exported.mutate()}
          >
            {exported.isPending ? 'Preparing…' : 'Export to Excel'}
          </Button>
        ) : null}
      </header>
      {exported.isError ? (
        <Alert tone="danger">Could not export. {exported.error.message}</Alert>
      ) : null}

      <Card>
        <form
          aria-label="Report filters"
          className="grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-[repeat(4,minmax(0,1fr))_auto]"
          onSubmit={(e) => e.preventDefault()}
        >
          <Field label="Period">
            {(id) => (
              <Select
                id={id}
                value={preset}
                onChange={(e) => {
                  const p = presets.find((x) => x.key === e.target.value);
                  if (p) apply({ from: p.from, to: p.to });
                }}
              >
                {preset ? null : <option value="">Chosen dates</option>}
                {presets.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="From">
            {(id) => (
              <Input
                id={id}
                type="date"
                value={values.from}
                max={values.to || undefined}
                onChange={(e) => apply({ from: e.target.value })}
              />
            )}
          </Field>
          <Field label="Until">
            {(id) => (
              <Input
                id={id}
                type="date"
                value={values.to}
                min={values.from || undefined}
                onChange={(e) => apply({ to: e.target.value })}
              />
            )}
          </Field>
          <Field label="Department">
            {(id) => (
              <Select
                id={id}
                value={values.departmentId}
                onChange={(e) => apply({ departmentId: e.target.value })}
              >
                <option value="">All departments</option>
                {r?.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <label className="flex items-center gap-2 self-end pb-2.5 text-[15px] sm:col-span-2 xl:col-span-1">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={values.old !== 'false'}
              onChange={(e) => apply({ old: e.target.checked ? '' : 'false' })}
            />
            Include old imported records
          </label>
        </form>
      </Card>

      {problem ? <Alert tone="warning">{problem}</Alert> : null}
      {report.isPending && !problem ? <Spinner /> : null}
      {report.isError ? (
        <Alert tone="danger">Could not load the report. {report.error.message}</Alert>
      ) : null}
      {r ? (
        <div
          className={cn(
            'flex flex-col gap-6 transition-opacity',
            report.isPlaceholderData && 'opacity-60',
          )}
          aria-busy={report.isFetching}
        >
          <p className="text-sm text-muted" aria-live="polite">
            {r.period.from ? formatDate(r.period.from) : 'The beginning'} –{' '}
            {r.period.to ? formatDate(r.period.to) : 'today'} · {r.department ?? 'All departments'}{' '}
            · old imported records {r.includesOld ? 'included' : 'left out'}
          </p>
          <Headline r={r} />
          <div className="grid gap-6 xl:grid-cols-2">
            <RequisitionsCard r={r} />
            <Section
              title="Hiring funnel"
              note="How far the applications received in the period got. Each stage includes the ones after it."
            >
              <BarTable
                label="Hiring funnel"
                head={['Stage reached', 'Applications', '% of all']}
                rows={FUNNEL_STAGES.map((s) => ({
                  name: FUNNEL_STAGE_LABEL[s],
                  value: r.applications.funnel[s],
                  extra: percent(r.applications.funnel[s], r.applications.total),
                }))}
                max={r.applications.total}
              />
            </Section>
            <Section title="Where the applications stand" note="The latest decision on each.">
              <BarTable
                label="Where the applications stand"
                head={['Decision', 'Applications']}
                rows={r.applications.outcomes.map((o) => ({ name: o.name, value: o.count }))}
              />
            </Section>
            <Section title="Sources" note="Where the applications came from, and who joined.">
              <BarTable
                label="Sources"
                head={['Source', 'Applications', 'Joined']}
                rows={r.applications.sources.map((s) => ({
                  name: s.name,
                  value: s.applications,
                  extra: `${number(s.joined)} (${percent(s.joined, s.applications)})`,
                }))}
              />
            </Section>
            <TimeToHireCard r={r} />
            <Section
              title="Why candidates did not join"
              note="For the applications received in the period."
            >
              <BarTable
                label="Why candidates did not join"
                head={['Reason', 'Candidates']}
                rows={r.applications.notJoiningReasons.map((o) => ({
                  name: o.name,
                  value: o.count,
                }))}
              />
            </Section>
            <Section title="Recruiters" note="Applications each recruiter handled, and who joined.">
              <BarTable
                label="Recruiters"
                head={['Recruiter', 'Applications', 'Joined']}
                rows={r.applications.recruiters.map((o) => ({
                  name: o.name,
                  value: o.applications,
                  extra: number(o.joined),
                }))}
              />
            </Section>
            <Section
              title="Employee referrals"
              note={`${number(r.referrals.submitted)} submitted in the period; ${number(r.referrals.joined)} joined. Where they stand now:`}
            >
              <BarTable
                label="Employee referrals"
                head={['Status', 'Referrals']}
                rows={r.referrals.byStatus.map((o) => ({ name: o.name, value: o.count }))}
              />
            </Section>
          </div>
          <DepartmentsCard r={r} />
        </div>
      ) : null}
    </div>
  );
}

function Headline({ r }: { r: ReportSummary }) {
  const tiles = [
    { label: 'Requisitions raised', value: number(r.requisitions.raised), icon: FileText },
    {
      label: 'Positions still open',
      value: number(r.requisitions.positions.open),
      icon: Briefcase,
    },
    { label: 'Applications received', value: number(r.applications.total), icon: Users },
    { label: 'Joined', value: number(r.applications.funnel.JOINED), icon: UserCheck },
    {
      label: 'Median days to hire',
      value: r.timeToHire.fromApplication.median ?? '–',
      icon: CalendarClock,
    },
  ];
  return (
    <section
      aria-label="Headline numbers"
      className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-5"
    >
      {tiles.map((t) => (
        <Card key={t.label} className="flex items-start gap-3 p-5">
          <span
            aria-hidden="true"
            className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary-ink"
          >
            <t.icon className="size-5" />
          </span>
          <span className="flex min-w-0 flex-col gap-1">
            <span className="min-h-10 text-sm leading-5 font-medium text-muted">{t.label}</span>
            <span className="text-3xl font-bold">{t.value}</span>
          </span>
        </Card>
      ))}
    </section>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <Card className="flex flex-col gap-3 p-5">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-lg font-semibold">{title}</h2>
        {note ? <p className="text-[13px] text-muted">{note}</p> : null}
      </div>
      {children}
    </Card>
  );
}

/**
 * A table with a bar per row: name, bar, number (and an optional further column).
 * The bars only repeat the numbers beside them, so they are hidden from screen readers.
 */
function BarTable({
  label,
  head,
  rows,
  max,
}: {
  label: string;
  head: string[];
  rows: { name: string; value: number; extra?: string }[];
  max?: number;
}) {
  if (rows.every((x) => x.value === 0)) {
    return <p className="text-sm text-muted">Nothing in this period.</p>;
  }
  const top = Math.max(1, max ?? 0, ...rows.map((x) => x.value));
  return (
    <table aria-label={label} className="w-full border-collapse text-left text-sm">
      <thead className="sr-only">
        <tr>
          <th scope="col">{head[0]}</th>
          <th scope="col">{head[1]}</th>
          {head[2] ? <th scope="col">{head[2]}</th> : null}
        </tr>
      </thead>
      <tbody>
        {rows.map((x) => (
          <tr
            key={x.name}
            className="group"
            title={`${x.name}: ${number(x.value)}${x.extra ? ` · ${head[2]}: ${x.extra}` : ''}`}
          >
            <th
              scope="row"
              className="w-[34%] py-1.5 pr-3 align-middle font-normal break-words sm:w-[38%]"
            >
              {x.name}
            </th>
            <td className="py-1.5 align-middle">
              <span className="flex items-center gap-2">
                <span aria-hidden="true" className="h-4 min-w-0 flex-1 rounded-r bg-primary-soft">
                  <span
                    className="block h-4 rounded-r bg-primary group-hover:bg-primary-hover"
                    style={{ width: `${(x.value / top) * 100}%` }}
                  />
                </span>
                <span className="w-10 shrink-0 text-right font-semibold tabular-nums sm:w-14">
                  {number(x.value)}
                </span>
              </span>
            </td>
            {head[2] ? (
              <td className="w-20 py-1.5 pl-2 text-right align-middle text-muted tabular-nums sm:w-24 sm:pl-3">
                {x.extra}
              </td>
            ) : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Figures({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {items.map((i) => (
        <div key={i.label} className="flex flex-col gap-0.5 rounded-lg bg-subtle p-3">
          <dt className="text-[13px] text-muted">{i.label}</dt>
          <dd className="text-xl font-semibold tabular-nums">{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function DaysLine({ label, d }: { label: string; d: DaysSummary }) {
  return (
    <p className="text-sm">
      <span className="font-medium">{label}:</span>{' '}
      {d.count === 0 ? (
        <span className="text-muted">nothing to measure yet</span>
      ) : (
        <>
          median <strong>{daysText(d.median)}</strong>, average {daysText(d.average)}{' '}
          <span className="text-muted">
            (fastest {daysText(d.fastest)}, slowest {daysText(d.slowest)}; {number(d.count)}{' '}
            counted)
          </span>
        </>
      )}
    </p>
  );
}

function RequisitionsCard({ r }: { r: ReportSummary }) {
  const q = r.requisitions;
  return (
    <Section
      title="Requisitions"
      note={`${number(q.raised)} raised in the period. Where they stand now:`}
    >
      <BarTable
        label="Requisitions by where they stand"
        head={['Stage', 'Requisitions']}
        rows={REQUISITION_STAGES.map((s) => ({
          name: REQUISITION_STAGE_LABEL[s],
          value: q.byStage[s],
        }))}
        max={q.raised}
      />
      <h3 className="pt-2 text-sm font-semibold">Positions on the approved requisitions</h3>
      <Figures
        items={[
          { label: 'Requested', value: number(q.positions.requested) },
          { label: 'Filled', value: number(q.positions.filled) },
          { label: 'Cancelled', value: number(q.positions.cancelled) },
          { label: 'Still open', value: number(q.positions.open) },
        ]}
      />
      <h3 className="pt-2 text-sm font-semibold">How long approval took (calendar days)</h3>
      <DaysLine label="Raised to the manager’s decision" d={q.daysToManager} />
      <DaysLine label="Raised to HR’s approval" d={q.daysToApproval} />
    </Section>
  );
}

function TimeToHireCard({ r }: { r: ReportSummary }) {
  return (
    <Section
      title="Time to hire"
      note="For the people who joined in the period, in calendar days. Joinings without a date are not counted."
    >
      <DaysLine label="Application received to joining" d={r.timeToHire.fromApplication} />
      <DaysLine label="Requisition approved by HR to joining" d={r.timeToHire.fromApproval} />
    </Section>
  );
}

function DepartmentsCard({ r }: { r: ReportSummary }) {
  const rows = r.requisitions.byDepartment;
  return (
    <Section title="Departments" note="Requisitions raised in the period, by department.">
      {rows.length === 0 ? (
        <p className="text-sm text-muted">Nothing in this period.</p>
      ) : (
        <div className="overflow-x-auto" role="region" aria-label="Departments" tabIndex={0}>
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-y border-border text-[13px] text-muted">
                {['Department', 'Raised', 'Approved', 'Positions', 'Filled', 'Still open'].map(
                  (h, i) => (
                    <th
                      key={h}
                      scope="col"
                      className={cn('px-3 py-3 font-semibold', i > 0 && 'text-right')}
                    >
                      {h}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.name} className="border-b border-subtle">
                  <th scope="row" className="px-3 py-2.5 font-medium">
                    {d.name}
                  </th>
                  {[d.raised, d.approved, d.positions, d.filled, d.open].map((v, i) => (
                    <td key={i} className="px-3 py-2.5 text-right tabular-nums">
                      {number(v)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}
