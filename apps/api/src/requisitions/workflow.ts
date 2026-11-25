/**
 * The approval workflow.
 *
 * Manager stage (Level 8)
 *   managerQueue   requisitions waiting for / decided by the signed-in manager
 *   managerDecide  approve → goes to HR · reject · ask for changes (BR-001, BR-017)
 * HR stage (Level 9)
 *   hrQueue        requisitions the manager approved: waiting / question sent / decided
 *   hrDecide       approve for recruitment · reject · ask the requester a question
 * Requester
 *   resubmit       edit and send back: after "changes requested" → the SAME manager, next
 *                  manager round; after a question from HR → back to HR ONLY, next HR round,
 *                  the manager's approval stands (owner decision D-008)
 *   cancel         until the manager decides, with a reason; nothing can happen to it afterwards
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
  cancelRequisitionSchema,
  hrDecisionSchema,
  managerDecisionSchema,
  requisitionInputSchema,
  resubmitNoteSchema,
  versionSchema,
  type CurrentUser,
  type HrQueueFilter,
  type HrQueueItem,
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
  cancellableByRequester,
  checkMasterChoices,
  fieldError,
  summaryInclude,
  toSummary,
  type RequisitionService,
} from './requisition-service';
import { STALE_MESSAGE } from './workflow-messages';

const DECISION_EVENT = {
  APPROVED: { event: 'MANAGER_APPROVED', template: 'REQ_MANAGER_APPROVED' },
  REJECTED: { event: 'MANAGER_REJECTED', template: 'REQ_MANAGER_REJECTED' },
  CHANGES_REQUESTED: { event: 'MANAGER_CHANGES_REQUESTED', template: 'REQ_CHANGES_REQUESTED' },
} as const satisfies Record<string, { event: string; template: RequisitionTemplate }>;

const HR_DECISION_EVENT = {
  APPROVED: { event: 'HR_APPROVED', template: 'REQ_HR_APPROVED' },
  REJECTED: { event: 'HR_REJECTED', template: 'REQ_HR_REJECTED' },
  CLARIFICATION_REQUIRED: { event: 'HR_CLARIFICATION_REQUIRED', template: 'REQ_HR_CLARIFICATION' },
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
      // A cancelled requisition no longer waits; it is listed with the decided ones.
      ...(filter === 'pending'
        ? { managerStatus: 'PENDING', recruitmentStatus: { not: 'CANCELLED' } }
        : { OR: [{ managerStatus: { not: 'PENDING' } }, { recruitmentStatus: 'CANCELLED' }] }),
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
        recruitmentStatus: true,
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
    if (current.recruitmentStatus === 'CANCELLED') {
      throw conflict('The requester cancelled this requisition.');
    }
    if (current.managerStatus !== 'PENDING') {
      throw conflict('This requisition has already been decided.');
    }
    if (current.version !== input.version) throw conflict(STALE_MESSAGE);

    const { event, template } = DECISION_EVENT[input.decision];
    const remarks = input.remarks || null;

    await prisma.$transaction(async (tx) => {
      const updated = await tx.requisition.updateMany({
        where: {
          id,
          version: input.version,
          managerStatus: 'PENDING',
          recruitmentStatus: 'NOT_STARTED',
        },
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
    const { responseNote } = resubmitNoteSchema.parse(body);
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
    if (current.recruitmentStatus === 'CANCELLED') {
      throw conflict('This requisition was cancelled, so it cannot be edited.');
    }
    // Which stage asked for the changes decides where it goes back to.
    const toManager = current.managerStatus === 'CHANGES_REQUESTED';
    const toHr =
      current.managerStatus === 'APPROVED' && current.hrStatus === 'CLARIFICATION_REQUIRED';
    if (!toManager && !toHr) {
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
    if (toManager && !current.manager.isActive) {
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
    const nextCycle = toManager ? current.managerCycle + 1 : current.hrCycle + 1;

    await prisma.$transaction(async (tx) => {
      const updated = await tx.requisition.updateMany({
        where: toManager
          ? { id, version, managerStatus: 'CHANGES_REQUESTED', recruitmentStatus: 'NOT_STARTED' }
          : { id, version, managerStatus: 'APPROVED', hrStatus: 'CLARIFICATION_REQUIRED' },
        data: {
          ...next,
          ...(toManager
            ? { managerStatus: 'PENDING', managerCycle: nextCycle }
            : { hrStatus: 'PENDING', hrCycle: nextCycle }),
          version: { increment: 1 },
        },
      });
      if (updated.count === 0) throw conflict(STALE_MESSAGE);

      await tx.requisitionHistory.create({
        data: {
          requisitionId: id,
          eventType: toManager ? 'RESUBMITTED' : 'RESUBMITTED_TO_HR',
          actorId: user.id,
          remarks: responseNote || null,
          changes: { cycle: nextCycle, fields: changes },
        },
      });
      await queueRequisitionEmail(tx, {
        template: toManager ? 'REQ_SUBMITTED' : 'REQ_RESUBMITTED_TO_HR',
        requisitionId: id,
        round: toManager ? `M${nextCycle}` : `H${nextCycle}`,
        recipientIds: toManager
          ? [current.managerId]
          : await activeUserIdsWithPermission(tx, 'requisition.hr_queue'),
        remarks: responseNote || null,
      });
      await tx.auditLog.create({
        data: auditData(req, {
          action: 'requisition.resubmitted',
          entityType: 'requisition',
          entityId: id,
          changes: {
            to: toManager ? 'MANAGER' : 'HR',
            cycle: nextCycle,
            changedFields: Object.keys(changes),
          },
        }),
      });
    });

    return requisitions.getDetail(id, user);
  }

  // -------------------------------------------------------------------------
  async function cancel(
    req: Request,
    user: CurrentUser,
    id: string,
    body: unknown,
  ): Promise<RequisitionDetail> {
    const input = cancelRequisitionSchema.parse(body);
    const current = await prisma.requisition.findUnique({ where: { id } });
    if (!current) throw notFound('Requisition not found');
    if (current.requesterId !== user.id) {
      await req.audit({
        action: 'requisition.cancel_denied',
        entityType: 'requisition',
        entityId: id,
        outcome: 'DENIED',
      });
      const canSeeIt =
        (current.managerId === user.id && has(user, 'requisition.manager_queue')) ||
        has(user, 'requisition.hr_queue');
      if (canSeeIt) throw forbidden('Only the requester can cancel this requisition.');
      throw notFound('Requisition not found');
    }
    if (current.recruitmentStatus === 'CANCELLED') {
      throw conflict('This requisition is already cancelled.');
    }
    if (!cancellableByRequester(current)) {
      throw conflict(
        'Your manager has already decided, so you can no longer cancel this requisition. Please ask HR.',
      );
    }
    if (current.version !== input.version) throw conflict(STALE_MESSAGE);

    await prisma.$transaction(async (tx) => {
      const updated = await tx.requisition.updateMany({
        where: {
          id,
          version: input.version,
          managerStatus: { in: ['PENDING', 'CHANGES_REQUESTED'] },
          recruitmentStatus: 'NOT_STARTED',
        },
        data: {
          recruitmentStatus: 'CANCELLED',
          positionsCancelled: current.vacancyCount,
          cancellationReason: input.reason,
          version: { increment: 1 },
        },
      });
      if (updated.count === 0) throw conflict(STALE_MESSAGE);

      await tx.requisitionHistory.create({
        data: {
          requisitionId: id,
          eventType: 'CANCELLED',
          actorId: user.id,
          remarks: input.reason,
          changes: { managerStatus: current.managerStatus, cycle: current.managerCycle },
        },
      });
      await queueRequisitionEmail(tx, {
        template: 'REQ_CANCELLED',
        requisitionId: id,
        round: 'C1', // can happen only once
        recipientIds: [current.managerId],
        remarks: input.reason,
      });
      await tx.auditLog.create({
        data: auditData(req, {
          action: 'requisition.cancelled',
          entityType: 'requisition',
          entityId: id,
          changes: { managerStatus: current.managerStatus },
        }),
      });
    });
    return requisitions.getDetail(id, user);
  }

  // -------------------------------------------------------------------------
  async function hrQueue(
    filter: HrQueueFilter,
    page: number,
    pageSize: number,
  ): Promise<Page<HrQueueItem>> {
    // BR-003: only requisitions the manager approved ever reach HR.
    const where: Prisma.RequisitionWhereInput = {
      managerStatus: 'APPROVED',
      hrStatus:
        filter === 'pending'
          ? 'PENDING'
          : filter === 'clarification'
            ? 'CLARIFICATION_REQUIRED'
            : { in: ['APPROVED', 'REJECTED'] },
    };
    const [rows, total] = await Promise.all([
      prisma.requisition.findMany({
        where,
        include: {
          ...summaryInclude,
          requester: { select: { fullName: true } },
          manager: { select: { fullName: true } },
        },
        // Waiting longest first; most recently decided first.
        orderBy:
          filter === 'decided'
            ? [{ updatedAt: 'desc' }, { requestNo: 'desc' }]
            : [{ updatedAt: 'asc' }, { requestNo: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.requisition.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        ...toSummary(r),
        requesterName: r.requester.fullName,
        managerName: r.manager.fullName,
        hrCycle: r.hrCycle,
      })),
      total,
      page,
      pageSize,
    };
  }

  // -------------------------------------------------------------------------
  async function hrDecide(
    req: Request,
    user: CurrentUser,
    id: string,
    body: unknown,
  ): Promise<RequisitionDetail> {
    const input = hrDecisionSchema.parse(body);
    const current = await prisma.requisition.findUnique({
      where: { id },
      select: {
        id: true,
        requesterId: true,
        managerId: true,
        hrStatus: true,
        hrCycle: true,
        version: true,
      },
    });
    if (!current) throw notFound('Requisition not found');

    // Nobody approves their own request, not even HR (separation of duties).
    if (current.requesterId === user.id) {
      await req.audit({
        action: 'requisition.hr_decision_denied',
        entityType: 'requisition',
        entityId: id,
        outcome: 'DENIED',
        changes: { decision: input.decision, reason: 'own_requisition' },
      });
      throw forbidden('You cannot decide on your own requisition. Another HR user must do it.');
    }
    if (current.hrStatus === 'NOT_STARTED') {
      throw conflict('This requisition has not been approved by the manager yet.');
    }
    if (current.hrStatus !== 'PENDING') {
      throw conflict(
        'This requisition is not waiting for HR (already decided, or waiting for the requester to answer).',
      );
    }
    if (current.version !== input.version) throw conflict(STALE_MESSAGE);

    const { event, template } = HR_DECISION_EVENT[input.decision];
    const remarks = input.remarks || null;

    await prisma.$transaction(async (tx) => {
      const updated = await tx.requisition.updateMany({
        where: { id, version: input.version, hrStatus: 'PENDING' },
        data: {
          hrStatus: input.decision,
          // BR-004: recruitment may start only after both approvals.
          ...(input.decision === 'APPROVED'
            ? { recruitmentStatus: 'APPROVED_FOR_RECRUITMENT' }
            : {}),
          version: { increment: 1 },
        },
      });
      if (updated.count === 0) throw conflict(STALE_MESSAGE);

      await tx.requisitionApproval.create({
        data: {
          requisitionId: id,
          stage: 'HR',
          cycle: current.hrCycle,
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
          changes: { cycle: current.hrCycle },
        },
      });
      await queueRequisitionEmail(tx, {
        template,
        requisitionId: id,
        round: `H${current.hrCycle}`,
        recipientIds:
          input.decision === 'CLARIFICATION_REQUIRED'
            ? [current.requesterId]
            : [current.requesterId, current.managerId],
        remarks,
      });
      await tx.auditLog.create({
        data: auditData(req, {
          action: 'requisition.hr_decided',
          entityType: 'requisition',
          entityId: id,
          changes: { decision: input.decision, cycle: current.hrCycle },
        }),
      });
    });

    return requisitions.getDetail(id, user);
  }

  return { managerQueue, managerDecide, hrQueue, hrDecide, resubmit, cancel };
}

export type WorkflowService = ReturnType<typeof createWorkflowService>;
