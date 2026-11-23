/**
 * The approval workflow (Level 8: manager stage).
 *
 *   managerQueue   requisitions waiting for / decided by the signed-in manager
 *   managerDecide  approve → goes to HR · reject · ask for changes (BR-001, BR-017)
 *   resubmit       the requester edits after "changes requested" → back to the SAME manager, next round
 *
 * Every change is ONE transaction: status + decision row + history + emails + audit.
 *
 * Two people acting at once is handled with OPTIMISTIC LOCKING: each action
 * carries the `version` the person was looking at, and the update only
 * happens "where version is still N". If someone else got there first, the
 * update touches 0 rows and the person is told to reload. PostgreSQL also
 * blocks a second decision for the same round (unique index, Level 3).
 */
import type { Request } from 'express';
import {
  managerDecisionSchema,
  requisitionInputSchema,
  versionSchema,
  type CurrentUser,
  type ManagerQueueFilter,
  type ManagerQueueItem,
  type Page,
  type Permission,
  type RequisitionDetail,
} from '@hr/shared';
import { auditData } from '../audit/audit-log';
import type { PrismaClient } from '../db/client';
import type { Prisma } from '../generated/prisma/client';
import { businessRule, conflict, forbidden, notFound } from '../lib/errors';
import { loadCompanySettings } from '../lib/settings';
import {
  activeUserIdsWithPermission,
  queueRequisitionEmail,
  type RequisitionTemplate,
} from '../notifications/outbox';
import {
  checkMasterChoices,
  fieldError,
  summaryInclude,
  toSummary,
  type RequisitionService,
} from './requisition-service';

export const STALE_MESSAGE =
  'This requisition was changed by someone else while you were looking at it. Please reload and try again.';

const DECISION_EVENT = {
  APPROVED: { event: 'MANAGER_APPROVED', template: 'REQ_MANAGER_APPROVED' },
  REJECTED: { event: 'MANAGER_REJECTED', template: 'REQ_MANAGER_REJECTED' },
  CHANGES_REQUESTED: { event: 'MANAGER_CHANGES_REQUESTED', template: 'REQ_CHANGES_REQUESTED' },
} as const satisfies Record<string, { event: string; template: RequisitionTemplate }>;

/** The fields a requester can change, compared to record "what changed" in the history. */
const EDITABLE_FIELDS = [
  'jobRoleId',
  'locationId',
  'domainId',
  'employmentTypeId',
  'hiringType',
  'priority',
  'vacancyCount',
  'minExperienceYears',
  'maxExperienceYears',
  'salaryBudgetMin',
  'salaryBudgetMax',
  'salaryCurrency',
  'reasonForHiring',
  'jobDescription',
  'requiredSkills',
  'remarks',
] as const;

const comparable = (value: unknown): string | null => {
  if (value === null || value === undefined || value === '') return null;
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'object' && 'toFixed' in value) return String(Number(value));
  return String(value);
};

export function createWorkflowService(prisma: PrismaClient, requisitions: RequisitionService) {
  const has = (user: CurrentUser, p: Permission) => user.permissions.includes(p);

  // -------------------------------------------------------------------------
  async function managerQueue(
    user: CurrentUser,
    filter: ManagerQueueFilter,
    page: number,
    pageSize: number,
  ): Promise<Page<ManagerQueueItem>> {
    const where: Prisma.RequisitionWhereInput = {
      managerId: user.id,
      managerStatus: filter === 'pending' ? 'PENDING' : { not: 'PENDING' },
    };
    const [rows, total] = await Promise.all([
      prisma.requisition.findMany({
        where,
        include: { ...summaryInclude, requester: { select: { fullName: true } } },
        // Oldest waiting first; most recently decided first.
        orderBy:
          filter === 'pending'
            ? [{ requirementReceivedAt: 'asc' }]
            : [{ updatedAt: 'desc' }, { requestNo: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.requisition.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        ...toSummary(r),
        requesterName: r.requester.fullName,
        managerCycle: r.managerCycle,
        requirementReceivedAt: r.requirementReceivedAt.toISOString(),
      })),
      total,
      page,
      pageSize,
    };
  }

  // -------------------------------------------------------------------------
  async function managerDecide(
    req: Request,
    user: CurrentUser,
    id: string,
    body: unknown,
  ): Promise<RequisitionDetail> {
    const input = managerDecisionSchema.parse(body);
    const current = await prisma.requisition.findUnique({
      where: { id },
      select: {
        id: true,
        managerId: true,
        requesterId: true,
        managerStatus: true,
        managerCycle: true,
        version: true,
      },
    });
    if (!current) throw notFound('Requisition not found');

    // BR-001: only the manager assigned to THIS requisition may decide.
    if (current.managerId !== user.id) {
      await req.audit({
        action: 'requisition.manager_decision_denied',
        entityType: 'requisition',
        entityId: id,
        outcome: 'DENIED',
        changes: { decision: input.decision },
      });
      const canSeeIt = current.requesterId === user.id || has(user, 'requisition.hr_queue');
      if (canSeeIt) throw forbidden('Only the assigned manager can decide on this requisition.');
      throw notFound('Requisition not found');
    }
    if (current.managerStatus !== 'PENDING') {
      throw conflict('This requisition has already been decided.');
    }
    if (current.version !== input.version) throw conflict(STALE_MESSAGE);

    const { event, template } = DECISION_EVENT[input.decision];
    const remarks = input.remarks || null;

    await prisma.$transaction(async (tx) => {
      const updated = await tx.requisition.updateMany({
        where: { id, version: input.version, managerStatus: 'PENDING' },
        data: {
          managerStatus: input.decision,
          // BR-003: HR's turn starts only after the manager approves.
          ...(input.decision === 'APPROVED' ? { hrStatus: 'PENDING' } : {}),
          version: { increment: 1 },
        },
      });
      if (updated.count === 0) throw conflict(STALE_MESSAGE);

      await tx.requisitionApproval.create({
        data: {
          requisitionId: id,
          stage: 'MANAGER',
          cycle: current.managerCycle,
          decision: input.decision,
          actorId: user.id,
          remarks,
        },
      });
      await tx.requisitionHistory.create({
        data: {
          requisitionId: id,
          eventType: event,
          actorId: user.id,
          remarks,
          changes: { cycle: current.managerCycle },
        },
      });
      await queueRequisitionEmail(tx, {
        template,
        requisitionId: id,
        round: `M${current.managerCycle}`,
        recipientIds:
          input.decision === 'APPROVED'
            ? await activeUserIdsWithPermission(tx, 'requisition.hr_queue')
            : [current.requesterId],
        remarks,
      });
      await tx.auditLog.create({
        data: auditData(req, {
          action: 'requisition.manager_decided',
          entityType: 'requisition',
          entityId: id,
          changes: { decision: input.decision, cycle: current.managerCycle },
        }),
      });
    });

    return requisitions.getDetail(id, user);
  }

  // -------------------------------------------------------------------------
  async function resubmit(
    req: Request,
    user: CurrentUser,
    id: string,
    body: unknown,
  ): Promise<RequisitionDetail> {
    const { version } = versionSchema.parse(body);
    const input = requisitionInputSchema.parse(body);

    const current = await prisma.requisition.findUnique({
      where: { id },
      include: { manager: { select: { isActive: true } } },
    });
    if (!current || current.requesterId !== user.id) {
      if (current) {
        await req.audit({
          action: 'requisition.edit_denied',
          entityType: 'requisition',
          entityId: id,
          outcome: 'DENIED',
        });
      }
      throw notFound('Requisition not found');
    }
    if (current.managerStatus !== 'CHANGES_REQUESTED') {
      throw conflict(
        'This requisition is not waiting for your changes, so it cannot be edited now.',
      );
    }
    if (current.version !== version) throw conflict(STALE_MESSAGE);

    const settings = await loadCompanySettings(prisma);
    const currency = input.salaryCurrency ?? current.salaryCurrency;
    const issues = await checkMasterChoices(prisma, input);
    if (!settings.allowedCurrencies.includes(currency)) {
      issues.push({
        path: 'salaryCurrency',
        message: `Currency must be one of: ${settings.allowedCurrencies.join(', ')}`,
      });
    }
    if (issues.length > 0) throw fieldError(issues);
    if (!current.manager.isActive) {
      throw businessRule('The manager on this requisition is deactivated. Please contact HR.');
    }

    const next = {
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
    };
    const changes: Record<string, { from: string | null; to: string | null }> = {};
    for (const field of EDITABLE_FIELDS) {
      const from = comparable(current[field]);
      const to = comparable(next[field]);
      if (from !== to) changes[field] = { from, to };
    }
    const nextCycle = current.managerCycle + 1;

    await prisma.$transaction(async (tx) => {
      const updated = await tx.requisition.updateMany({
        where: { id, version, managerStatus: 'CHANGES_REQUESTED' },
        data: {
          ...next,
          managerStatus: 'PENDING',
          managerCycle: nextCycle,
          version: { increment: 1 },
        },
      });
      if (updated.count === 0) throw conflict(STALE_MESSAGE);

      await tx.requisitionHistory.create({
        data: {
          requisitionId: id,
          eventType: 'RESUBMITTED',
          actorId: user.id,
          changes: { cycle: nextCycle, fields: changes },
        },
      });
      await queueRequisitionEmail(tx, {
        template: 'REQ_SUBMITTED',
        requisitionId: id,
        round: `M${nextCycle}`,
        recipientIds: [current.managerId],
      });
      await tx.auditLog.create({
        data: auditData(req, {
          action: 'requisition.resubmitted',
          entityType: 'requisition',
          entityId: id,
          changes: { cycle: nextCycle, changedFields: Object.keys(changes) },
        }),
      });
    });

    return requisitions.getDetail(id, user);
  }

  return { managerQueue, managerDecide, resubmit };
}

export type WorkflowService = ReturnType<typeof createWorkflowService>;
