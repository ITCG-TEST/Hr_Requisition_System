/**
 * Requisition business logic: raise, list own, view one (Level 6).
 * Decisions and resubmission live in workflow.ts (Level 8+), reusing the
 * shapes and helpers exported here.
 *
 * Routes stay thin (parse input, call this, send the result). All rules live
 * here, and the database checks from Level 3 are the last line of defence.
 */
import type { Request } from 'express';
import {
  HIRING_PRIORITIES,
  HIRING_TYPES,
  requisitionInputSchema,
  type CurrentUser,
  type FieldIssue,
  type MyRequisitionCounts,
  type MyRequisitionFilter,
  type NamedRef,
  type Page,
  type Permission,
  type RequisitionDetail,
  type RequisitionAction,
  type RequisitionFormOptions,
  type RequisitionSummary,
} from '@hr/shared';
import { auditData } from '../audit/audit-log';
import type { PrismaClient } from '../db/client';
import type { Prisma } from '../generated/prisma/client';
import { companyDate, companyYear } from '../lib/company-time';
import { AppError, businessRule, notFound } from '../lib/errors';
import { loadCompanySettings } from '../lib/settings';
import { queueRequisitionEmail } from '../notifications/outbox';
import { nextNumber } from './request-number';
import { recruitmentActions, type RecruitmentState } from './recruitment';

// ---------------------------------------------------------------------------
// Shapes loaded from the database
// ---------------------------------------------------------------------------

export const ref = { select: { id: true, name: true } } as const;

export const summaryInclude = {
  jobRole: ref,
  department: { select: { name: true } },
} satisfies Prisma.RequisitionInclude;

export const detailInclude = {
  ...summaryInclude,
  requester: { select: { id: true, fullName: true, employeeCode: true } },
  manager: { select: { id: true, fullName: true } },
  recruiter: { select: { id: true, fullName: true } },
  location: ref,
  domain: ref,
  employmentType: ref,
  approvals: {
    orderBy: { decidedAt: 'asc' },
    include: { actor: { select: { fullName: true } } },
  },
  history: {
    orderBy: { occurredAt: 'asc' },
    include: { actor: { select: { fullName: true } } },
  },
} satisfies Prisma.RequisitionInclude;

export type SummaryRow = Prisma.RequisitionGetPayload<{ include: typeof summaryInclude }>;
export type DetailRow = Prisma.RequisitionGetPayload<{ include: typeof detailInclude }>;

const isoDate = (d: Date) => d.toISOString().slice(0, 10);
export const person = (u: { id: string; fullName: string }): NamedRef => ({
  id: u.id,
  name: u.fullName,
});

export function toSummary(r: SummaryRow): RequisitionSummary {
  return {
    id: r.id,
    requestNo: r.requestNo,
    jobRole: r.jobRole.name,
    department: r.department.name,
    vacancyCount: r.vacancyCount,
    priority: r.priority,
    requisitionDate: isoDate(r.requisitionDate),
    managerStatus: r.managerStatus,
    hrStatus: r.hrStatus,
    recruitmentStatus: r.recruitmentStatus,
    positionsFilled: r.positionsFilled,
    createdAt: r.createdAt.toISOString(),
  };
}

/** Question G (D-019): the requester may cancel until the manager decides; after that, HR. */
export const cancellableByRequester = (r: Pick<DetailRow, 'managerStatus' | 'recruitmentStatus'>) =>
  (r.managerStatus === 'PENDING' || r.managerStatus === 'CHANGES_REQUESTED') &&
  r.recruitmentStatus === 'NOT_STARTED';

/**
 * What the person looking at this requisition may do right now. The web app
 * shows buttons from this list; the API checks the same rules again on every action.
 */
export function allowedActions(
  r: Pick<DetailRow, 'requesterId' | 'managerId' | 'managerStatus'> & RecruitmentState,
  viewer: CurrentUser,
): RequisitionAction[] {
  const has = (p: Permission) => viewer.permissions.includes(p);
  const actions: RequisitionAction[] = [];
  if (
    r.managerId === viewer.id &&
    has('requisition.manager_queue') &&
    r.managerStatus === 'PENDING' &&
    r.recruitmentStatus !== 'CANCELLED'
  ) {
    actions.push('MANAGER_DECIDE');
  }
  if (has('requisition.approve_hr') && r.hrStatus === 'PENDING' && r.requesterId !== viewer.id) {
    actions.push('HR_DECIDE');
  }
  if (
    r.requesterId === viewer.id &&
    has('requisition.create') &&
    r.recruitmentStatus !== 'CANCELLED' &&
    (r.managerStatus === 'CHANGES_REQUESTED' ||
      (r.managerStatus === 'APPROVED' && r.hrStatus === 'CLARIFICATION_REQUIRED'))
  ) {
    actions.push('RESUBMIT');
  }
  if (r.requesterId === viewer.id && has('requisition.create') && cancellableByRequester(r)) {
    actions.push('CANCEL');
  }
  return [...actions, ...recruitmentActions(r, viewer)];
}

export function toDetail(r: DetailRow, viewer: CurrentUser): RequisitionDetail {
  return {
    ...toSummary(r),
    version: r.version,
    allowedActions: allowedActions(r, viewer),
    requester: { ...person(r.requester), employeeCode: r.requester.employeeCode },
    manager: person(r.manager),
    recruiter: r.recruiter ? person(r.recruiter) : null,
    positionsCancelled: r.positionsCancelled,
    isPublished: r.isPublished,
    location: r.location,
    domain: r.domain,
    employmentType: r.employmentType,
    jobRoleId: r.jobRole.id,
    hiringType: r.hiringType,
    minExperienceYears: r.minExperienceYears.toNumber(),
    maxExperienceYears: r.maxExperienceYears.toNumber(),
    salaryBudgetMin: r.salaryBudgetMin?.toFixed(2) ?? null,
    salaryBudgetMax: r.salaryBudgetMax?.toFixed(2) ?? null,
    salaryCurrency: r.salaryCurrency,
    reasonForHiring: r.reasonForHiring,
    jobDescription: r.jobDescription,
    requiredSkills: r.requiredSkills,
    remarks: r.remarks,
    requirementReceivedAt: r.requirementReceivedAt.toISOString(),
    approvals: r.approvals.map((a) => ({
      stage: a.stage,
      cycle: a.cycle,
      decision: a.decision,
      actor: a.actor.fullName,
      remarks: a.remarks,
      decidedAt: a.decidedAt.toISOString(),
    })),
    history: r.history.map((h) => ({
      eventType: h.eventType,
      actor: h.actor?.fullName ?? null,
      remarks: h.remarks,
      occurredAt: h.occurredAt.toISOString(),
    })),
  };
}

/** "Closed" = finished one way or another; everything else is still in progress. */
export const closedWhere: Prisma.RequisitionWhereInput = {
  OR: [
    { managerStatus: 'REJECTED' },
    { hrStatus: 'REJECTED' },
    { recruitmentStatus: { in: ['COMPLETED', 'CANCELLED', 'CLOSED'] } },
  ],
};

export const fieldError = (issues: FieldIssue[]) =>
  new AppError(400, 'VALIDATION_ERROR', 'Some fields are missing or invalid', issues);

/** Every chosen list value must exist and still be active. */
export async function checkMasterChoices(
  prisma: PrismaClient,
  input: {
    jobRoleId: string;
    locationId: string;
    domainId: string;
    employmentTypeId: string;
  },
): Promise<FieldIssue[]> {
  const active = { isActive: true };
  const [jobRole, location, domain, employmentType] = await Promise.all([
    prisma.designation.findFirst({ where: { id: input.jobRoleId, ...active } }),
    prisma.location.findFirst({ where: { id: input.locationId, ...active } }),
    prisma.domain.findFirst({ where: { id: input.domainId, ...active } }),
    prisma.employmentType.findFirst({ where: { id: input.employmentTypeId, ...active } }),
  ]);
  const issues: FieldIssue[] = [];
  if (!jobRole) issues.push({ path: 'jobRoleId', message: 'This job role is not available' });
  if (!location) issues.push({ path: 'locationId', message: 'This location is not available' });
  if (!domain) issues.push({ path: 'domainId', message: 'This domain is not available' });
  if (!employmentType) {
    issues.push({ path: 'employmentTypeId', message: 'This employment type is not available' });
  }
  return issues;
}

// ---------------------------------------------------------------------------

export function createRequisitionService(prisma: PrismaClient) {
  /** The requester's department and manager, and anything that stops them submitting. */
  async function requesterContext(userId: string) {
    const requester = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        fullName: true,
        departmentId: true,
        department: ref,
        manager: { select: { id: true, fullName: true, isActive: true } },
      },
    });
    const blockers: string[] = [];
    if (!requester.department) {
      blockers.push('Your department is not set in the HR system. Please contact HR.');
    }
    if (!requester.manager) {
      blockers.push(
        'You have no reporting manager in the HR system, so nobody could approve your request. Please contact HR.',
      );
    } else if (!requester.manager.isActive) {
      blockers.push('Your reporting manager’s account is deactivated. Please contact HR.');
    }
    return { requester, blockers };
  }

  async function activeMasterOptions() {
    const where = { isActive: true };
    const orderBy = [{ sortOrder: 'asc' as const }, { name: 'asc' as const }];
    const select = { id: true, name: true };
    const [jobRoles, locations, domains, employmentTypes] = await Promise.all([
      prisma.designation.findMany({ where, orderBy, select }),
      prisma.location.findMany({ where, orderBy, select }),
      prisma.domain.findMany({ where, orderBy, select }),
      prisma.employmentType.findMany({ where, orderBy, select }),
    ]);
    return { jobRoles, locations, domains, employmentTypes };
  }

  async function formOptions(user: CurrentUser): Promise<RequisitionFormOptions> {
    const [{ requester, blockers }, masters, settings] = await Promise.all([
      requesterContext(user.id),
      activeMasterOptions(),
      loadCompanySettings(prisma),
    ]);
    return {
      requester: {
        fullName: requester.fullName,
        department: requester.department,
        manager: requester.manager ? person(requester.manager) : null,
      },
      blockers,
      today: companyDate(new Date(), settings.timeZone),
      ...masters,
      hiringTypes: HIRING_TYPES,
      priorities: HIRING_PRIORITIES,
      currencies: { default: settings.defaultCurrency, allowed: settings.allowedCurrencies },
    };
  }

  /**
   * Raise AND submit a requisition (there are no drafts in the approved design).
   * One transaction: number → requisition → history → email to manager → audit.
   */
  async function create(
    req: Request,
    user: CurrentUser,
    body: unknown,
  ): Promise<RequisitionDetail> {
    const input = requisitionInputSchema.parse(body);
    const settings = await loadCompanySettings(prisma);

    const currency = input.salaryCurrency ?? settings.defaultCurrency;
    const issues = await checkMasterChoices(prisma, input);
    if (!settings.allowedCurrencies.includes(currency)) {
      issues.push({
        path: 'salaryCurrency',
        message: `Currency must be one of: ${settings.allowedCurrencies.join(', ')}`,
      });
    }
    if (issues.length > 0) throw fieldError(issues);

    const { requester, blockers } = await requesterContext(user.id);
    if (blockers.length > 0 || !requester.department || !requester.manager) {
      throw businessRule(blockers[0] ?? 'You cannot raise a requisition right now.');
    }
    const department = requester.department;
    const manager = requester.manager;

    const now = new Date();
    const today = companyDate(now, settings.timeZone);

    const id = await prisma.$transaction(async (tx) => {
      const requestNo = await nextNumber(tx, 'HR', companyYear(now, settings.timeZone));

      const created = await tx.requisition.create({
        data: {
          requestNo,
          requesterId: user.id,
          departmentId: department.id,
          managerId: manager.id,
          requirementReceivedAt: now,
          requisitionDate: new Date(`${today}T00:00:00Z`),
          jobRoleId: input.jobRoleId,
          locationId: input.locationId,
          domainId: input.domainId,
          employmentTypeId: input.employmentTypeId,
          hiringType: input.hiringType,
          priority: input.priority,
          vacancyCount: input.vacancyCount,
          minExperienceYears: input.minExperienceYears,
          maxExperienceYears: input.maxExperienceYears,
          salaryBudgetMin: input.salaryBudgetMin ?? null,
          salaryBudgetMax: input.salaryBudgetMax ?? null,
          salaryCurrency: currency,
          reasonForHiring: input.reasonForHiring,
          jobDescription: input.jobDescription,
          requiredSkills: input.requiredSkills,
          remarks: input.remarks || null,
        },
        include: { jobRole: { select: { name: true } } },
      });

      await tx.requisitionHistory.create({
        data: {
          requisitionId: created.id,
          eventType: 'SUBMITTED',
          actorId: user.id,
          changes: { requestNo, managerId: manager.id, cycle: created.managerCycle },
        },
      });

      await queueRequisitionEmail(tx, {
        template: 'REQ_SUBMITTED',
        requisitionId: created.id,
        round: `M${created.managerCycle}`,
        recipientIds: [manager.id],
      });

      await tx.auditLog.create({
        data: auditData(req, {
          action: 'requisition.submitted',
          entityType: 'requisition',
          entityId: created.id,
          changes: { requestNo },
        }),
      });

      return created.id;
    });

    return getDetail(id, user);
  }

  async function getDetail(id: string, viewer: CurrentUser): Promise<RequisitionDetail> {
    const row = await prisma.requisition.findUnique({ where: { id }, include: detailInclude });
    if (!row) throw notFound('Requisition not found');
    return toDetail(row, viewer);
  }

  /**
   * Who may open a requisition:
   *   the requester · its assigned manager · HR.
   * Everyone else gets 404 — not 403 — so they can't even learn that it exists.
   */
  async function getForViewer(req: Request, user: CurrentUser, id: string) {
    const row = await prisma.requisition.findUnique({ where: { id }, include: detailInclude });
    const has = (p: Permission) => user.permissions.includes(p);
    const allowed =
      row !== null &&
      ((row.requesterId === user.id && has('requisition.view_own')) ||
        (row.managerId === user.id && has('requisition.manager_queue')) ||
        has('requisition.hr_queue'));
    if (!allowed) {
      if (row) {
        await req.audit({
          action: 'requisition.view_denied',
          entityType: 'requisition',
          entityId: row.id,
          outcome: 'DENIED',
        });
      }
      throw notFound('Requisition not found');
    }
    return toDetail(row, user);
  }

  async function listMine(
    user: CurrentUser,
    filter: MyRequisitionFilter,
    page: number,
    pageSize: number,
  ): Promise<Page<RequisitionSummary>> {
    const where: Prisma.RequisitionWhereInput = {
      requesterId: user.id,
      ...(filter === 'closed' ? closedWhere : filter === 'open' ? { NOT: closedWhere } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.requisition.findMany({
        where,
        include: summaryInclude,
        orderBy: [{ createdAt: 'desc' }, { requestNo: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.requisition.count({ where }),
    ]);
    return { items: rows.map(toSummary), total, page, pageSize };
  }

  async function countsMine(user: CurrentUser): Promise<MyRequisitionCounts> {
    const mine = { requesterId: user.id };
    const notClosed = { NOT: closedWhere };
    const count = (where: Prisma.RequisitionWhereInput) =>
      prisma.requisition.count({ where: { AND: [mine, where] } });
    const [total, needsYourAction, waitingForManager, waitingForHr, inRecruitment, closed] =
      await Promise.all([
        count({}),
        // A cancelled requisition keeps its manager status, but waits for nobody.
        count({
          AND: [
            {
              OR: [{ managerStatus: 'CHANGES_REQUESTED' }, { hrStatus: 'CLARIFICATION_REQUIRED' }],
            },
            notClosed,
          ],
        }),
        count({ AND: [{ managerStatus: 'PENDING' }, notClosed] }),
        count({ hrStatus: 'PENDING' }),
        count({ AND: [{ hrStatus: 'APPROVED' }, notClosed] }),
        count(closedWhere),
      ]);
    return { total, needsYourAction, waitingForManager, waitingForHr, inRecruitment, closed };
  }

  return { formOptions, create, getDetail, getForViewer, listMine, countsMine };
}

export type RequisitionService = ReturnType<typeof createRequisitionService>;
