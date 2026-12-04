/**
 * Referral timeline (Module 3, R7): when each referral was submitted, reached each stage
 * and closed, and how many days it took. Read from the status history, which cannot be
 * changed (trigger), so the dates are the moments HR actually acted.
 *
 * For HR and Admin (referral.view_timeline). Only what the timeline needs: no phone,
 * email, resume or notes (D-036). The Excel export is for HR (referral.manage), recorded.
 */
import type { Request } from 'express';
import {
  CLOSED_REFERRAL_STATUSES,
  REFERRAL_RESULT_OF,
  REFERRAL_STAGES,
  REFERRAL_TIMELINE_EXPORT_LIMIT,
  referralTimelineQuerySchema,
  type Page,
  type ReferralResult,
  type ReferralStatus,
  type ReferralTimeline,
  type ReferralTimelineItem,
  type ReferralTimelineQuery,
} from '@hr/shared';
import type { PrismaClient } from '../db/client';
import type { Prisma } from '../generated/prisma/client';
import { companyDate } from '../lib/company-time';
import { businessRule } from '../lib/errors';
import { loadCompanySettings } from '../lib/settings';
import { writeXlsx, type XlsxCell } from '../lib/xlsx-writer';

interface Step {
  fromStatus: ReferralStatus | null;
  toStatus: ReferralStatus;
  changedAt: Date;
}

/** Whole calendar days between two 'YYYY-MM-DD' dates. */
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** The timeline of one referral from its history (oldest first or not: it is sorted). */
export function timelineOf(
  submittedAt: Date,
  history: Step[],
  now: Date,
  timeZone: string,
): ReferralTimeline {
  // Notes and link changes keep the status: they are not a step.
  const steps = history
    .filter((h) => h.fromStatus !== h.toStatus)
    .sort((a, b) => a.changedAt.getTime() - b.changedAt.getTime());
  const reached = (status: ReferralStatus) =>
    steps.find((s) => s.toStatus === status)?.changedAt.toISOString() ?? null;
  const stages = Object.fromEntries(
    REFERRAL_STAGES.map((s) => [s, s === 'SUBMITTED' ? submittedAt.toISOString() : reached(s)]),
  ) as ReferralTimeline['stages'];
  const end = steps.find((s) => REFERRAL_RESULT_OF[s.toStatus]);
  const closed = end
    ? {
        at: end.changedAt.toISOString(),
        result: REFERRAL_RESULT_OF[end.toStatus]!,
        atStage: end.fromStatus ?? 'SUBMITTED',
      }
    : null;
  return {
    stages,
    closed,
    days: daysBetween(
      companyDate(submittedAt, timeZone),
      companyDate(end?.changedAt ?? now, timeZone),
    ),
  };
}

const include = {
  referrer: { select: { fullName: true } },
  requisition: { select: { requestNo: true, jobRole: { select: { name: true } } } },
  linkedRequisition: { select: { requestNo: true, jobRole: { select: { name: true } } } },
  statusHistory: { select: { fromStatus: true, toStatus: true, changedAt: true } },
} satisfies Prisma.ReferralInclude;

const RESULT_STATUS: Record<ReferralResult, ReferralStatus> = {
  HIRED: 'JOINED',
  REJECTED: 'REJECTED',
  WITHDRAWN: 'WITHDRAWN',
};
const STAGE_LABEL: Record<ReferralStatus, string> = {
  SUBMITTED: 'Submitted',
  HR_REVIEW: 'Under HR review',
  SHORTLISTED: 'Shortlisted',
  INTERVIEW: 'Interview',
  SELECTED: 'Selected',
  JOINED: 'Joined',
  REJECTED: 'Not selected',
  WITHDRAWN: 'Withdrawn',
};
const RESULT_LABEL: Record<ReferralResult, string> = {
  HIRED: 'Hired',
  REJECTED: 'Not selected',
  WITHDRAWN: 'Withdrawn',
};
const EXPORT_HEADER = [
  'Referral ID',
  'Candidate',
  'Position',
  'Request ID',
  'Referred by',
  'Status',
  'Submitted',
  'HR review',
  'Shortlisted',
  'Interview',
  'Selected',
  'Closed',
  'Result',
  'Closed at stage',
  'Days',
];

export function createReferralTimelineService(prisma: PrismaClient) {
  async function where(q: ReferralTimelineQuery, timeZone: string) {
    const closedOnly = q.state === 'closed' || q.result || q.closedFrom || q.closedTo;
    const conditions: Prisma.ReferralWhereInput[] = [];
    if (q.state === 'open') conditions.push({ status: { notIn: [...CLOSED_REFERRAL_STATUSES] } });
    if (closedOnly) conditions.push({ status: { in: [...CLOSED_REFERRAL_STATUSES] } });
    if (q.result) conditions.push({ status: RESULT_STATUS[q.result] });
    if (q.closedFrom || q.closedTo) {
      // The day it closed, as the company sees it.
      const ids = await prisma.$queryRaw<{ id: string }[]>`
        SELECT DISTINCT h.referral_id AS id FROM referral_status_history h
         WHERE h.to_status::text IN ('JOINED', 'REJECTED', 'WITHDRAWN')
           AND h.from_status IS DISTINCT FROM h.to_status
           AND (h.changed_at AT TIME ZONE ${timeZone})::date >= ${q.closedFrom ?? '0001-01-01'}::date
           AND (h.changed_at AT TIME ZONE ${timeZone})::date <= ${q.closedTo ?? '9999-12-31'}::date`;
      conditions.push({ id: { in: ids.map((i) => i.id) } });
    }
    if (q.search) {
      conditions.push({
        OR: [
          { candidateName: { contains: q.search, mode: 'insensitive' } },
          { referralNo: { contains: q.search, mode: 'insensitive' } },
          { referrer: { fullName: { contains: q.search, mode: 'insensitive' } } },
        ],
      });
    }
    return { AND: conditions } satisfies Prisma.ReferralWhereInput;
  }

  const order = (q: ReferralTimelineQuery) => {
    const d = q.sort === 'oldest' ? 'asc' : 'desc';
    return [
      { createdAt: d },
      { referralNo: d },
    ] satisfies Prisma.ReferralOrderByWithRelationInput[];
  };

  const toItem = (
    r: Prisma.ReferralGetPayload<{ include: typeof include }>,
    now: Date,
    timeZone: string,
  ): ReferralTimelineItem => ({
    id: r.id,
    referralNo: r.referralNo,
    candidateName: r.candidateName,
    position: r.requisition?.jobRole.name ?? r.linkedRequisition?.jobRole.name ?? null,
    requestNo: r.requisition?.requestNo ?? r.linkedRequisition?.requestNo ?? null,
    category: r.category,
    status: r.status,
    referrerName: r.referrer.fullName,
    timeline: timelineOf(r.createdAt, r.statusHistory, now, timeZone),
  });

  async function list(query: unknown): Promise<Page<ReferralTimelineItem>> {
    const q = referralTimelineQuerySchema.parse(query);
    const { timeZone } = await loadCompanySettings(prisma);
    const w = await where(q, timeZone);
    const [rows, total] = await Promise.all([
      prisma.referral.findMany({
        where: w,
        include,
        orderBy: order(q),
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      prisma.referral.count({ where: w }),
    ]);
    const now = new Date();
    return {
      items: rows.map((r) => toItem(r, now, timeZone)),
      total,
      page: q.page,
      pageSize: q.pageSize,
    };
  }

  async function exportFile(req: Request, query: unknown) {
    const q = referralTimelineQuerySchema.parse(query);
    const { timeZone } = await loadCompanySettings(prisma);
    const w = await where(q, timeZone);
    const count = await prisma.referral.count({ where: w });
    if (count > REFERRAL_TIMELINE_EXPORT_LIMIT) {
      throw businessRule(
        `${count} referrals match; at most ${REFERRAL_TIMELINE_EXPORT_LIMIT} can be exported at once. Narrow the filters.`,
      );
    }
    const rows = await prisma.referral.findMany({ where: w, include, orderBy: order(q) });
    const now = new Date();
    const day = (iso: string | null) => (iso ? companyDate(new Date(iso), timeZone) : null);
    const cells: XlsxCell[][] = rows.map((r) => {
      const i = toItem(r, now, timeZone);
      const t = i.timeline;
      return [
        i.referralNo,
        i.candidateName,
        i.position,
        i.requestNo,
        i.referrerName,
        STAGE_LABEL[i.status],
        ...REFERRAL_STAGES.map((s) => day(t.stages[s])),
        day(t.closed?.at ?? null),
        t.closed ? RESULT_LABEL[t.closed.result] : 'Open',
        t.closed ? STAGE_LABEL[t.closed.atStage] : null,
        t.days,
      ];
    });
    const content = writeXlsx('Referral timeline', EXPORT_HEADER, cells);
    await req.audit({
      action: 'referral.timeline_exported',
      entityType: 'referral',
      changes: { rows: rows.length, filters: q },
    });
    return { content, fileName: `referral_timeline_${companyDate(now, timeZone)}.xlsx` };
  }

  return { list, exportFile };
}
export type ReferralTimelineService = ReturnType<typeof createReferralTimelineService>;
