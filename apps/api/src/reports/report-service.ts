/**
 * Reports (R1, D-050): totals for a period, read from the records themselves. Needs
 * report.view (HR); the Excel file also report.export. Never a candidate's name or
 * contact details: only counts, days and the names of lists (sources, reasons,
 * departments) and recruiters.
 *
 * The rules for what counts in the period are in packages/shared/src/reports.ts.
 */
import type { Request } from 'express';
import {
  FINAL_DECISION_LABEL,
  FINAL_DECISIONS,
  FUNNEL_STAGE_LABEL,
  FUNNEL_STAGES,
  REFERRAL_STATUS_LABEL,
  REFERRAL_STATUSES,
  reportQuerySchema,
  REQUISITION_STAGE_LABEL,
  REQUISITION_STAGES,
  type CountRow,
  type DaysSummary,
  type FinalDecision,
  type FunnelStage,
  type ReportQuery,
  type ReportSummary,
  type RequisitionStage,
} from '@hr/shared';
import type { PrismaClient } from '../db/client';
import type { Prisma } from '../generated/prisma/client';
import { companyDate, daysBetween, nextDay, startOfCompanyDay } from '../lib/company-time';
import { businessRule } from '../lib/errors';
import { loadCompanySettings } from '../lib/settings';
import { writeXlsxBook, type XlsxCell } from '../lib/xlsx-writer';

const round1 = (n: number) => Math.round(n * 10) / 10;

export function summarizeDays(values: number[]): DaysSummary {
  const days = values.filter((d) => Number.isFinite(d) && d >= 0).sort((a, b) => a - b);
  const n = days.length;
  if (n === 0) return { count: 0, median: null, average: null, fastest: null, slowest: null };
  const mid = Math.floor(n / 2);
  const median = n % 2 ? days[mid]! : (days[mid - 1]! + days[mid]!) / 2;
  return {
    count: n,
    median: round1(median),
    average: round1(days.reduce((a, b) => a + b, 0) / n),
    fastest: days[0]!,
    slowest: days[n - 1]!,
  };
}

/** Same words as the requester sees (web overallStatus), grouped for the report. */
export function requisitionStage(r: {
  managerStatus: string;
  hrStatus: string;
  recruitmentStatus: string;
}): RequisitionStage {
  if (r.recruitmentStatus === 'CANCELLED') return 'CANCELLED';
  if (r.managerStatus === 'REJECTED' || r.hrStatus === 'REJECTED') return 'REJECTED';
  if (r.managerStatus === 'CHANGES_REQUESTED') return 'CHANGES_REQUESTED';
  if (r.managerStatus === 'PENDING') return 'WITH_MANAGER';
  if (r.hrStatus === 'APPROVED') return 'APPROVED';
  return 'WITH_HR';
}

const OFFER_OR_LATER: readonly FinalDecision[] = [
  'OFFER_RELEASED',
  'OFFER_ACCEPTED',
  'OFFER_DECLINED',
  'JOINED',
  'NOT_JOINED',
];

/** How far one application got (each stage includes the ones after it). */
export function funnelStage(a: {
  finalDecision: FinalDecision;
  screenings: { status: string }[];
  interviews: { status: string; result: string }[];
  decisions: { decision: FinalDecision }[];
  joining: { status: string } | null;
}): FunnelStage {
  if (a.joining?.status === 'JOINED' || a.finalDecision === 'JOINED') return 'JOINED';
  if (
    a.joining ||
    OFFER_OR_LATER.includes(a.finalDecision) ||
    a.decisions.some((d) => OFFER_OR_LATER.includes(d.decision))
  ) {
    return 'OFFERED';
  }
  if (
    a.interviews.some(
      (i) => i.status === 'COMPLETED' || ['SELECTED', 'REJECTED', 'ON_HOLD'].includes(i.result),
    )
  ) {
    return 'INTERVIEWED';
  }
  if (a.interviews.length > 0 || a.screenings.some((s) => s.status !== 'PENDING')) {
    return 'SCREENED';
  }
  return 'APPLIED';
}

/** Counts by name, largest first, then A–Z. */
function tally(names: string[]): CountRow[] {
  const map = new Map<string, number>();
  for (const n of names) map.set(n, (map.get(n) ?? 0) + 1);
  return [...map]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

const dateOnly = (day: string) => new Date(`${day}T00:00:00Z`);
const dayOf = (d: Date) => d.toISOString().slice(0, 10);

export function createReportService(prisma: PrismaClient) {
  async function build(q: ReportQuery): Promise<ReportSummary> {
    const { timeZone } = await loadCompanySettings(prisma);
    const departments = await prisma.department.findMany({
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    const department = q.departmentId
      ? departments.find((d) => d.id === q.departmentId)
      : undefined;
    if (q.departmentId && !department) throw businessRule('This department does not exist.');

    // A moment in time inside the period (company days).
    const at: Prisma.DateTimeFilter | undefined =
      q.from || q.to
        ? {
            ...(q.from ? { gte: startOfCompanyDay(q.from, timeZone) } : {}),
            ...(q.to ? { lt: startOfCompanyDay(nextDay(q.to), timeZone) } : {}),
          }
        : undefined;
    // A date (no time) inside the period.
    const onDay: Prisma.DateTimeNullableFilter | undefined =
      q.from || q.to
        ? {
            ...(q.from ? { gte: dateOnly(q.from) } : {}),
            ...(q.to ? { lte: dateOnly(q.to) } : {}),
          }
        : undefined;
    const inDepartment = q.departmentId ? { departmentId: q.departmentId } : undefined;

    // ---- Requisitions raised in the period ----
    const requisitions = await prisma.requisition.findMany({
      where: { ...(at ? { createdAt: at } : {}), ...(inDepartment ?? {}) },
      select: {
        createdAt: true,
        managerStatus: true,
        hrStatus: true,
        recruitmentStatus: true,
        vacancyCount: true,
        positionsFilled: true,
        positionsCancelled: true,
        department: { select: { name: true } },
        approvals: { select: { stage: true, decision: true, decidedAt: true } },
      },
    });
    const byStage = Object.fromEntries(REQUISITION_STAGES.map((s) => [s, 0])) as Record<
      RequisitionStage,
      number
    >;
    const positions = { requested: 0, filled: 0, cancelled: 0, open: 0 };
    const toManager: number[] = [];
    const toApproval: number[] = [];
    const depts = new Map<string, ReportSummary['requisitions']['byDepartment'][number]>();
    for (const r of requisitions) {
      const stage = requisitionStage(r);
      byStage[stage] += 1;
      const raised = companyDate(r.createdAt, timeZone);
      const first = r.approvals
        .filter((a) => a.stage === 'MANAGER')
        .sort((a, b) => a.decidedAt.getTime() - b.decidedAt.getTime())[0];
      if (first) toManager.push(daysBetween(raised, companyDate(first.decidedAt, timeZone)));
      const approved = r.approvals
        .filter((a) => a.stage === 'HR' && a.decision === 'APPROVED')
        .sort((a, b) => b.decidedAt.getTime() - a.decidedAt.getTime())[0];
      if (approved) toApproval.push(daysBetween(raised, companyDate(approved.decidedAt, timeZone)));

      const d = depts.get(r.department.name) ?? {
        name: r.department.name,
        raised: 0,
        approved: 0,
        positions: 0,
        filled: 0,
        open: 0,
      };
      d.raised += 1;
      if (stage === 'APPROVED') {
        const finished = ['COMPLETED', 'CLOSED'].includes(r.recruitmentStatus);
        const open = finished
          ? 0
          : Math.max(0, r.vacancyCount - r.positionsFilled - r.positionsCancelled);
        positions.requested += r.vacancyCount;
        positions.filled += r.positionsFilled;
        positions.cancelled += r.positionsCancelled;
        positions.open += open;
        d.approved += 1;
        d.positions += r.vacancyCount;
        d.filled += r.positionsFilled;
        d.open += open;
      }
      depts.set(r.department.name, d);
    }

    // ---- Applications received in the period ----
    const applicationWhere: Prisma.CandidateRequisitionWhereInput = {
      ...(inDepartment ? { requisition: inDepartment } : {}),
      OR: [
        { isLegacy: false, ...(at ? { createdAt: at } : {}) },
        ...(q.old
          ? [{ isLegacy: true, ...(onDay ? { candidate: { receivedDate: onDay } } : {}) }]
          : []),
      ],
    };
    const applications = await prisma.candidateRequisition.findMany({
      where: applicationWhere,
      select: {
        finalDecision: true,
        legacyRecruiterName: true,
        recruiter: { select: { fullName: true } },
        source: { select: { name: true } },
        candidate: { select: { source: { select: { name: true } } } },
        screenings: { select: { status: true } },
        interviews: { select: { status: true, result: true } },
        decisions: { select: { decision: true } },
        joining: { select: { status: true, nonJoiningReason: { select: { name: true } } } },
      },
    });
    const reached = Object.fromEntries(FUNNEL_STAGES.map((s) => [s, 0])) as Record<
      FunnelStage,
      number
    >;
    const sources = new Map<string, { name: string; applications: number; joined: number }>();
    const recruiters = new Map<string, { name: string; applications: number; joined: number }>();
    const outcomes = new Map<FinalDecision, number>();
    const reasons: string[] = [];
    for (const a of applications) {
      const stage = funnelStage(a);
      const level = FUNNEL_STAGES.indexOf(stage);
      for (const s of FUNNEL_STAGES.slice(0, level + 1)) reached[s] += 1;
      const joined = stage === 'JOINED' ? 1 : 0;
      const sourceName = a.source?.name ?? a.candidate.source.name;
      const src = sources.get(sourceName) ?? { name: sourceName, applications: 0, joined: 0 };
      src.applications += 1;
      src.joined += joined;
      sources.set(sourceName, src);
      const who = a.recruiter?.fullName ?? (a.legacyRecruiterName?.trim() || 'Not assigned');
      const rec = recruiters.get(who) ?? { name: who, applications: 0, joined: 0 };
      rec.applications += 1;
      rec.joined += joined;
      recruiters.set(who, rec);
      outcomes.set(a.finalDecision, (outcomes.get(a.finalDecision) ?? 0) + 1);
      if (a.joining?.status === 'NOT_JOINED') {
        reasons.push(a.joining.nonJoiningReason?.name ?? 'No reason recorded');
      }
    }
    const byCount = <T extends { name: string; applications: number }>(rows: Iterable<T>) =>
      [...rows].sort((x, y) => y.applications - x.applications || x.name.localeCompare(y.name));

    // ---- Joined in the period: how long it took ----
    const joinings = await prisma.candidateJoining.findMany({
      where: {
        status: 'JOINED',
        dateUnknown: false,
        joiningDate: onDay ?? { not: null },
        application: {
          ...(inDepartment ? { requisition: inDepartment } : {}),
          ...(q.old ? {} : { isLegacy: false }),
        },
      },
      select: {
        joiningDate: true,
        application: {
          select: {
            isLegacy: true,
            createdAt: true,
            candidate: { select: { receivedDate: true } },
            requisition: {
              select: {
                approvals: {
                  where: { stage: 'HR', decision: 'APPROVED' },
                  select: { decidedAt: true },
                  orderBy: { decidedAt: 'desc' },
                  take: 1,
                },
              },
            },
          },
        },
      },
    });
    const fromApplication: number[] = [];
    const fromApproval: number[] = [];
    for (const j of joinings) {
      const joined = dayOf(j.joiningDate!);
      const a = j.application;
      const received = a.isLegacy
        ? a.candidate.receivedDate && dayOf(a.candidate.receivedDate)
        : companyDate(a.createdAt, timeZone);
      if (received) fromApplication.push(daysBetween(received, joined));
      const approval = a.requisition?.approvals[0];
      if (approval)
        fromApproval.push(daysBetween(companyDate(approval.decidedAt, timeZone), joined));
    }

    // ---- Referrals submitted in the period ----
    const referrals = await prisma.referral.findMany({
      where: {
        ...(at ? { createdAt: at } : {}),
        ...(inDepartment
          ? { OR: [{ requisition: inDepartment }, { linkedRequisition: inDepartment }] }
          : {}),
      },
      select: { status: true },
    });
    const referralCounts = new Map<string, number>();
    for (const r of referrals)
      referralCounts.set(r.status, (referralCounts.get(r.status) ?? 0) + 1);

    return {
      period: { from: q.from ?? null, to: q.to ?? null },
      department: department?.name ?? null,
      includesOld: q.old,
      requisitions: {
        raised: requisitions.length,
        byStage,
        positions,
        daysToManager: summarizeDays(toManager),
        daysToApproval: summarizeDays(toApproval),
        byDepartment: [...depts.values()].sort(
          (x, y) => y.raised - x.raised || x.name.localeCompare(y.name),
        ),
      },
      applications: {
        total: applications.length,
        funnel: reached,
        outcomes: FINAL_DECISIONS.filter((d) => outcomes.get(d)).map((d) => ({
          name: FINAL_DECISION_LABEL[d],
          count: outcomes.get(d)!,
        })),
        sources: byCount(sources.values()),
        notJoiningReasons: tally(reasons),
        recruiters: byCount(recruiters.values()),
      },
      timeToHire: {
        fromApplication: summarizeDays(fromApplication),
        fromApproval: summarizeDays(fromApproval),
      },
      referrals: {
        submitted: referrals.length,
        byStatus: REFERRAL_STATUSES.filter((s) => referralCounts.get(s)).map((s) => ({
          name: REFERRAL_STATUS_LABEL[s],
          count: referralCounts.get(s)!,
        })),
        joined: referralCounts.get('JOINED') ?? 0,
      },
      departments,
    };
  }

  async function summary(query: unknown) {
    return build(reportQuerySchema.parse(query));
  }

  async function exportFile(req: Request, query: unknown) {
    const q = reportQuerySchema.parse(query);
    const r = await build(q);
    const { timeZone } = await loadCompanySettings(prisma);
    const pct = (part: number, whole: number) => (whole ? round1((part / whole) * 100) : null);
    const days = (label: string, d: DaysSummary): XlsxCell[][] => [
      [`${label}: median days`, d.median],
      [`${label}: average days`, d.average],
      [`${label}: counted`, d.count],
    ];
    const summaryRows: XlsxCell[][] = [
      ['From', r.period.from ?? 'The beginning'],
      ['Until', r.period.to ?? 'Today'],
      ['Department', r.department ?? 'All departments'],
      ['Old imported records', r.includesOld ? 'Included' : 'Left out'],
      ['Requisitions raised', r.requisitions.raised],
      ...REQUISITION_STAGES.map((s): XlsxCell[] => [
        `Requisitions: ${REQUISITION_STAGE_LABEL[s].toLowerCase()}`,
        r.requisitions.byStage[s],
      ]),
      ['Positions requested (approved requisitions)', r.requisitions.positions.requested],
      ['Positions filled', r.requisitions.positions.filled],
      ['Positions cancelled', r.requisitions.positions.cancelled],
      ['Positions still open', r.requisitions.positions.open],
      ...days('Raised to manager decision', r.requisitions.daysToManager),
      ...days('Raised to HR approval', r.requisitions.daysToApproval),
      ['Applications received', r.applications.total],
      ...days('Application to joining', r.timeToHire.fromApplication),
      ...days('HR approval to joining', r.timeToHire.fromApproval),
      ['Referrals submitted', r.referrals.submitted],
      ['Referrals joined', r.referrals.joined],
    ];
    const content = writeXlsxBook([
      { name: 'Summary', header: ['Measure', 'Value'], rows: summaryRows },
      {
        name: 'Departments',
        header: ['Department', 'Raised', 'Approved', 'Positions', 'Filled', 'Still open'],
        rows: r.requisitions.byDepartment.map((d) => [
          d.name,
          d.raised,
          d.approved,
          d.positions,
          d.filled,
          d.open,
        ]),
      },
      {
        name: 'Hiring funnel',
        header: ['Stage reached', 'Applications', '% of all applications'],
        rows: FUNNEL_STAGES.map((s) => [
          FUNNEL_STAGE_LABEL[s],
          r.applications.funnel[s],
          pct(r.applications.funnel[s], r.applications.total),
        ]),
      },
      {
        name: 'Where they stand',
        header: ['Decision', 'Applications'],
        rows: r.applications.outcomes.map((o) => [o.name, o.count]),
      },
      {
        name: 'Sources',
        header: ['Source', 'Applications', 'Joined', 'Joined %'],
        rows: r.applications.sources.map((s) => [
          s.name,
          s.applications,
          s.joined,
          pct(s.joined, s.applications),
        ]),
      },
      {
        name: 'Not joining reasons',
        header: ['Reason', 'Candidates'],
        rows: r.applications.notJoiningReasons.map((o) => [o.name, o.count]),
      },
      {
        name: 'Recruiters',
        header: ['Recruiter', 'Applications', 'Joined'],
        rows: r.applications.recruiters.map((o) => [o.name, o.applications, o.joined]),
      },
      {
        name: 'Referrals',
        header: ['Status', 'Referrals'],
        rows: r.referrals.byStatus.map((o) => [o.name, o.count]),
      },
    ]);
    await req.audit({
      action: 'report.exported',
      entityType: 'report',
      changes: { filters: q },
    });
    return { content, fileName: `recruitment_report_${companyDate(new Date(), timeZone)}.xlsx` };
  }

  return { summary, exportFile };
}
export type ReportService = ReturnType<typeof createReportService>;
