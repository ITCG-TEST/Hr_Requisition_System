/**
 * Candidates (Module 2, D7): search, the six tiles, one candidate's whole record with a
 * timeline, and an export. Read only: candidates are created by verification (D4) and
 * from referrals (R6); recruitment steps for new candidates are later levels.
 *
 * Salaries need candidate.view_confidential, and so do remarks (screening, interviews,
 * follow-ups, decisions, joining). The export never contains salaries or remarks.
 */
import type { Request } from 'express';
import {
  CANDIDATE_EXPORT_LIMIT,
  candidateFilterSchema,
  candidateQuerySchema,
  isOpenDecision,
  nextDecisions,
  normalizeEmail,
  type CandidateDetail,
  type CandidateFilterOptions,
  type CandidateFilter,
  type CandidateListItem,
  type CandidateQuery,
  type CandidateSummary,
  type CurrentUser,
  type FinalDecision,
  type Page,
  type TimelineEvent,
} from '@hr/shared';
import type { PrismaClient } from '../db/client';
import type { Prisma } from '../generated/prisma/client';
import { businessRule, notFound } from '../lib/errors';
import { writeXlsx, type XlsxCell } from '../lib/xlsx-writer';

export const DECISION_LABEL: Record<FinalDecision, string> = {
  IN_PROGRESS: 'In progress',
  ON_HOLD: 'On hold',
  SELECTED: 'Selected',
  REJECTED: 'Rejected',
  OFFER_RELEASED: 'Offer released',
  OFFER_ACCEPTED: 'Offer accepted',
  OFFER_DECLINED: 'Offer declined',
  JOINED: 'Joined',
  NOT_JOINED: 'Not joined',
  WITHDRAWN: 'Withdrawn',
  NOT_RECORDED: 'Not recorded (old data)',
};
const RESULT_LABEL = {
  PENDING: 'Pending',
  SELECTED: 'Selected',
  REJECTED: 'Rejected',
  ON_HOLD: 'On hold',
  PENDING_FEEDBACK: 'Feedback pending',
} as const;
const ORIGIN_LABEL = { DIRECT: 'Added by HR', REFERRAL: 'Referral', IMPORT: 'Old data import' };
const VERIFIED_LABEL = {
  PENDING: 'waits for verification',
  APPROVED: 'approved',
  DUPLICATE_LINKED: 'linked',
  REJECTED: 'rejected',
};

/** Requisition states in which candidates may be worked on, and in which they may join (C1). */
export const WORKABLE = ['APPROVED_FOR_RECRUITMENT', 'IN_PROGRESS', 'PARTIALLY_FILLED', 'ON_HOLD'];
export const JOINABLE = ['IN_PROGRESS', 'PARTIALLY_FILLED'];

/** What may be recorded on an application now (C1). Old data is history only. */
export function stepsAllowed(a: {
  isLegacy: boolean;
  finalDecision: FinalDecision;
  requisition: { recruitmentStatus: string } | null;
}) {
  const canRecord =
    !a.isLegacy &&
    isOpenDecision(a.finalDecision) &&
    WORKABLE.includes(a.requisition?.recruitmentStatus ?? '');
  return {
    canRecord,
    nextDecisions: canRecord ? nextDecisions(a.finalDecision) : [],
    canRecordJoining:
      canRecord &&
      a.finalDecision === 'OFFER_ACCEPTED' &&
      JOINABLE.includes(a.requisition!.recruitmentStatus),
  };
}

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const num = (d: Prisma.Decimal | null) => (d === null ? null : d.toNumber());

const listInclude = {
  source: { select: { name: true } },
  domain: { select: { name: true } },
  experienceBand: { select: { name: true } },
  _count: { select: { applications: true } },
  applications: {
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: {
      finalDecision: true,
      legacyJobRole: true,
      requisition: { select: { requestNo: true, jobRole: { select: { name: true } } } },
    },
  },
} satisfies Prisma.CandidateInclude;
type ListRow = Prisma.CandidateGetPayload<{ include: typeof listInclude }>;

const jobOf = (a: ListRow['applications'][number]) =>
  a.requisition
    ? `${a.requisition.requestNo} · ${a.requisition.jobRole.name}`
    : (a.legacyJobRole ?? 'Old application');

/** exportLimit: only tests change it (the plan's limit is CANDIDATE_EXPORT_LIMIT). */
export function createCandidateService(
  prisma: PrismaClient,
  options: { exportLimit?: number } = {},
) {
  const exportLimit = options.exportLimit ?? CANDIDATE_EXPORT_LIMIT;
  function where(f: CandidateFilter): Prisma.CandidateWhereInput {
    const search = f.search;
    const digits = search?.replace(/\D/g, '') ?? '';
    return {
      ...(f.origin ? { origin: f.origin } : {}),
      ...(f.sourceId ? { sourceId: f.sourceId } : {}),
      ...(f.domainId ? { domainId: f.domainId } : {}),
      ...(f.experienceBandId ? { experienceBandId: f.experienceBandId } : {}),
      ...(f.finalDecision ? { applications: { some: { finalDecision: f.finalDecision } } } : {}),
      ...(f.receivedFrom || f.receivedTo
        ? {
            receivedDate: {
              ...(f.receivedFrom ? { gte: new Date(f.receivedFrom) } : {}),
              ...(f.receivedTo ? { lte: new Date(f.receivedTo) } : {}),
            },
          }
        : {}),
      ...(search
        ? {
            OR: [
              { fullName: { contains: search, mode: 'insensitive' } },
              { candidateNo: { contains: search, mode: 'insensitive' } },
              { emailNormalized: { contains: normalizeEmail(search) } },
              // "98765 43210" finds the stored 919876543210.
              ...(digits.length >= 4 ? [{ phoneNormalized: { contains: digits } }] : []),
            ],
          }
        : {}),
    };
  }
  function orderBy(f: CandidateFilter): Prisma.CandidateOrderByWithRelationInput[] {
    switch (f.sort) {
      case 'name':
        return [{ fullName: 'asc' }, { candidateNo: 'asc' }];
      case 'number':
        return [{ candidateNo: 'desc' }];
      case 'oldest':
        return [{ receivedDate: { sort: 'asc', nulls: 'first' } }, { candidateNo: 'asc' }];
      default:
        return [{ receivedDate: { sort: 'desc', nulls: 'last' } }, { candidateNo: 'desc' }];
    }
  }
  const toItem = (c: ListRow): CandidateListItem => ({
    id: c.id,
    candidateNo: c.candidateNo,
    fullName: c.fullName,
    phone: c.phone,
    email: c.email,
    currentLocation: c.currentLocation,
    currentCompany: c.currentCompany,
    currentDesignation: c.currentDesignation,
    origin: c.origin,
    receivedDate: day(c.receivedDate),
    source: c.source.name,
    domain: c.domain?.name ?? null,
    experienceBand: c.experienceBand?.name ?? null,
    applications: c._count.applications,
    latest: c.applications[0]
      ? { job: jobOf(c.applications[0]), decision: c.applications[0].finalDecision }
      : null,
  });

  async function list(query: unknown): Promise<Page<CandidateListItem>> {
    const q: CandidateQuery = candidateQuerySchema.parse(query);
    const w = where(q);
    const [rows, total] = await Promise.all([
      prisma.candidate.findMany({
        where: w,
        include: listInclude,
        orderBy: orderBy(q),
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      prisma.candidate.count({ where: w }),
    ]);
    return { items: rows.map(toItem), total, page: q.page, pageSize: q.pageSize };
  }

  async function summary(): Promise<CandidateSummary> {
    const [total, imported, pendingVerification, verified, duplicates] = await Promise.all([
      prisma.candidate.count(),
      prisma.candidate.count({ where: { origin: 'IMPORT' } }),
      prisma.importRecord.count({
        where: {
          verificationStatus: 'PENDING',
          rowAction: { not: 'SKIP' },
          batch: { status: 'IMPORTED' },
        },
      }),
      prisma.importRecord.count({ where: { verificationStatus: 'APPROVED' } }),
      prisma.importRecord.count({ where: { verificationStatus: 'DUPLICATE_LINKED' } }),
    ]);
    return {
      total,
      newRecords: total - imported,
      imported,
      pendingVerification,
      verified,
      duplicates,
    };
  }

  // -------------------------------------------------------------------------
  const name = { select: { fullName: true } } as const;
  const detailInclude = {
    source: { select: { name: true } },
    domain: { select: { name: true } },
    experienceBand: { select: { name: true } },
    createdBy: name,
    referralsLinked: {
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        referralNo: true,
        status: true,
        createdAt: true,
        referrer: name,
      },
    },
    applications: {
      orderBy: { createdAt: 'asc' },
      include: {
        requisition: {
          select: {
            id: true,
            requestNo: true,
            recruitmentStatus: true,
            jobRole: { select: { name: true } },
          },
        },
        recruiter: name,
        source: { select: { name: true } },
        referral: { select: { referralNo: true } },
        importRecord: {
          select: { rowNumber: true, batch: { select: { id: true, originalFileName: true } } },
        },
        screenings: { orderBy: { createdAt: 'asc' }, include: { screenedBy: name } },
        interviews: { orderBy: { roundNumber: 'asc' }, include: { interviewer: name } },
        followUps: { orderBy: { contactedAt: 'asc' }, include: { contactedBy: name } },
        decisions: { orderBy: { decidedAt: 'asc' }, include: { decidedBy: name } },
        joining: { include: { nonJoiningReason: { select: { name: true } } } },
      },
    },
  } satisfies Prisma.CandidateInclude;

  async function detail(user: CurrentUser, id: string): Promise<CandidateDetail> {
    const c = await prisma.candidate.findUnique({ where: { id }, include: detailInclude });
    if (!c) throw notFound('Candidate not found');
    // Rows of imports that became, or were linked to, this candidate.
    const importRows = await prisma.importRecord.findMany({
      where: { resultingCandidateId: id },
      orderBy: { verifiedAt: 'asc' },
      select: {
        id: true,
        rowNumber: true,
        verificationStatus: true,
        verifiedAt: true,
        verifiedBy: name,
        batch: { select: { id: true, originalFileName: true } },
      },
    });
    const confidential = user.permissions.includes('candidate.view_confidential');
    const secret = (s: string | null) => (confidential ? s : null);
    const hasSalary = c.currentSalary !== null || c.expectedSalary !== null;

    const applications = c.applications.map((a) => ({
      id: a.id,
      version: a.version,
      ...stepsAllowed(a),
      requisition: a.requisition
        ? {
            id: a.requisition.id,
            requestNo: a.requisition.requestNo,
            jobRole: a.requisition.jobRole.name,
          }
        : null,
      isLegacy: a.isLegacy,
      jobRole: a.requisition?.jobRole.name ?? a.legacyJobRole,
      legacyRequestRef: a.legacyRequestRef,
      recruiter: a.recruiter?.fullName ?? a.legacyRecruiterName,
      source: a.source?.name ?? null,
      referralNo: a.referral?.referralNo ?? null,
      fromImport: a.importRecord
        ? {
            batchId: a.importRecord.batch.id,
            fileName: a.importRecord.batch.originalFileName,
            rowNumber: a.importRecord.rowNumber,
          }
        : null,
      finalDecision: a.finalDecision,
      createdAt: a.createdAt.toISOString(),
      screenings: a.screenings.map((s) => ({
        status: s.status,
        screenedOn: day(s.screenedOn),
        by: s.screenedBy?.fullName ?? null,
        remarks: secret(s.remarks),
      })),
      interviews: a.interviews.map((i) => ({
        id: i.id,
        round: i.roundNumber,
        at: i.scheduledAt?.toISOString() ?? null,
        timeUnknown: i.timeUnknown,
        interviewer: i.interviewer?.fullName ?? i.externalInterviewerName,
        status: i.status,
        result: i.result,
        remarks: secret(i.remarks),
      })),
      followUps: a.followUps.map((f) => ({
        at: f.contactedAt.toISOString(),
        timeUnknown: f.timeUnknown,
        by: f.contactedBy?.fullName ?? f.contactedByName,
        outcome: f.outcome,
        nextFollowUpOn: day(f.nextFollowUpOn),
        remarks: secret(f.remarks),
      })),
      decisions: a.decisions.map((d) => ({
        decision: d.decision,
        by: d.decidedBy.fullName,
        at: d.decidedAt.toISOString(),
        remarks: secret(d.remarks),
      })),
      joining: a.joining
        ? {
            status: a.joining.status,
            joiningDate: day(a.joining.joiningDate),
            dateUnknown: a.joining.dateUnknown,
            reason: a.joining.nonJoiningReason?.name ?? null,
            remarks: secret(a.joining.remarks),
          }
        : null,
    }));

    return {
      id: c.id,
      version: c.version,
      candidateNo: c.candidateNo,
      fullName: c.fullName,
      phone: c.phone,
      email: c.email,
      currentLocation: c.currentLocation,
      currentCompany: c.currentCompany,
      currentDesignation: c.currentDesignation,
      qualification: c.qualification,
      totalExperienceYears: num(c.totalExperienceYears),
      noticePeriodDays: c.noticePeriodDays,
      reasonForJobChange: c.reasonForJobChange,
      linkedinUrl: c.linkedinUrl,
      origin: c.origin,
      receivedDate: day(c.receivedDate),
      source: c.source.name,
      domain: c.domain?.name ?? null,
      experienceBand: c.experienceBand?.name ?? null,
      createdBy: c.createdBy.fullName,
      createdAt: c.createdAt.toISOString(),
      salary:
        confidential && hasSalary
          ? {
              current: num(c.currentSalary),
              expected: num(c.expectedSalary),
              currency: c.salaryCurrency,
              period: c.salaryPeriod,
            }
          : null,
      salaryHidden: !confidential && hasSalary,
      applications,
      referrals: c.referralsLinked.map((r) => ({
        id: r.id,
        referralNo: r.referralNo,
        referrer: r.referrer.fullName,
        status: r.status,
        createdAt: r.createdAt.toISOString(),
      })),
      importRows: importRows.map((r) => ({
        id: r.id,
        batchId: r.batch.id,
        fileName: r.batch.originalFileName,
        rowNumber: r.rowNumber,
        status: r.verificationStatus,
        verifiedBy: r.verifiedBy?.fullName ?? null,
        verifiedAt: r.verifiedAt?.toISOString() ?? null,
      })),
      timeline: timeline(c, applications, importRows),
    };
  }

  /** Everything that happened, newest first. Steps without any date are left out. */
  function timeline(
    c: Prisma.CandidateGetPayload<{ include: typeof detailInclude }>,
    apps: CandidateDetail['applications'],
    imports: {
      rowNumber: number;
      verifiedAt: Date | null;
      verificationStatus: keyof typeof VERIFIED_LABEL;
      verifiedBy: { fullName: string } | null;
      batch: { originalFileName: string };
    }[],
  ): TimelineEvent[] {
    const events: TimelineEvent[] = [
      {
        at: c.createdAt.toISOString(),
        dateOnly: false,
        kind: 'created',
        text: `Candidate ${c.candidateNo} created (${ORIGIN_LABEL[c.origin].toLowerCase()})`,
        by: c.createdBy.fullName,
      },
    ];
    for (const r of c.referralsLinked) {
      events.push({
        at: r.createdAt.toISOString(),
        dateOnly: false,
        kind: 'referral',
        text: `Referred by ${r.referrer.fullName} (${r.referralNo})`,
        by: r.referrer.fullName,
      });
    }
    for (const r of imports) {
      if (!r.verifiedAt) continue;
      events.push({
        at: r.verifiedAt.toISOString(),
        dateOnly: false,
        kind: 'import',
        text: `Row ${r.rowNumber} of ${r.batch.originalFileName} ${VERIFIED_LABEL[r.verificationStatus]}`,
        by: r.verifiedBy?.fullName ?? null,
      });
    }
    for (const a of apps) {
      const job = a.requisition
        ? `${a.requisition.requestNo} · ${a.requisition.jobRole}`
        : (a.jobRole ?? 'a job');
      if (!a.isLegacy) {
        events.push({
          at: a.createdAt,
          dateOnly: false,
          kind: 'application',
          text: `Added to ${job}`,
          by: null,
        });
      }
      for (const s of a.screenings) {
        if (!s.screenedOn) continue;
        events.push({
          at: s.screenedOn,
          dateOnly: true,
          kind: 'screening',
          text: `Screening for ${job}: ${RESULT_LABEL[s.status]}`,
          by: s.by,
        });
      }
      for (const i of a.interviews) {
        if (!i.at) continue;
        events.push({
          at: i.at,
          dateOnly: i.timeUnknown,
          kind: 'interview',
          text: `Interview round ${i.round} for ${job}: ${RESULT_LABEL[i.result]}`,
          by: i.interviewer,
        });
      }
      for (const f of a.followUps) {
        events.push({
          at: f.at,
          dateOnly: f.timeUnknown,
          kind: 'follow_up',
          text: `Contacted about ${job}${f.outcome ? `: ${f.outcome}` : ''}`,
          by: f.by,
        });
      }
      for (const d of a.decisions) {
        events.push({
          at: d.at,
          dateOnly: false,
          kind: 'decision',
          text: `Decision for ${job}: ${DECISION_LABEL[d.decision]}`,
          by: d.by,
        });
      }
      if (a.joining?.joiningDate) {
        events.push({
          at: a.joining.joiningDate,
          dateOnly: true,
          kind: 'joining',
          text: a.joining.status === 'JOINED' ? `Joined (${job})` : `Did not join (${job})`,
          by: null,
        });
      }
    }
    return events.sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0));
  }

  // -------------------------------------------------------------------------
  const EXPORT_HEADER = [
    'Candidate no',
    'Name',
    'Phone',
    'Email',
    'Location',
    'Source',
    'Department / Domain',
    'Experience band',
    'Experience (years)',
    'Company',
    'Designation',
    'Qualification',
    'Notice period (days)',
    'Received date',
    'Origin',
    'Applications',
    'Latest job',
    'Latest decision',
  ];

  /** The filtered list as an Excel file: no salaries, no remarks; recorded. */
  async function exportFile(req: Request, query: unknown) {
    const f = candidateFilterSchema.parse(query);
    const w = where(f);
    const count = await prisma.candidate.count({ where: w });
    if (count > exportLimit) {
      throw businessRule(
        `${count} candidates match; at most ${exportLimit} can be exported at once. Narrow the filters.`,
      );
    }
    const rows = await prisma.candidate.findMany({
      where: w,
      include: listInclude,
      orderBy: orderBy(f),
    });
    const cells: XlsxCell[][] = rows.map((r) => {
      const item = toItem(r);
      return [
        item.candidateNo,
        item.fullName,
        item.phone,
        item.email,
        item.currentLocation,
        item.source,
        item.domain,
        item.experienceBand,
        num(r.totalExperienceYears),
        item.currentCompany,
        item.currentDesignation,
        r.qualification,
        r.noticePeriodDays,
        item.receivedDate,
        ORIGIN_LABEL[item.origin],
        item.applications,
        item.latest?.job ?? null,
        item.latest ? DECISION_LABEL[item.latest.decision] : null,
      ];
    });
    const content = writeXlsx('Candidates', EXPORT_HEADER, cells);
    await req.audit({
      action: 'candidate.exported',
      entityType: 'candidate',
      changes: { rows: rows.length, filters: f },
    });
    return {
      content,
      fileName: `candidates_${new Date().toISOString().slice(0, 10)}.xlsx`,
    };
  }

  async function filterOptions(): Promise<CandidateFilterOptions> {
    const select = { id: true, name: true, isActive: true } as const;
    const orderBy = [{ sortOrder: 'asc' as const }, { name: 'asc' as const }];
    const [sources, domains, bands] = await Promise.all([
      prisma.candidateSource.findMany({ select, orderBy }),
      prisma.domain.findMany({ select, orderBy }),
      prisma.experienceBand.findMany({ select, orderBy }),
    ]);
    const map = (rows: { id: string; name: string; isActive: boolean }[]) =>
      rows.map((r) => ({ id: r.id, name: r.name, hidden: !r.isActive }));
    return { sources: map(sources), domains: map(domains), experienceBands: map(bands) };
  }

  return { list, summary, filterOptions, detail, exportFile };
}
export type CandidateService = ReturnType<typeof createCandidateService>;
