/**
 * Recruitment tracking (Level 10), after BOTH approvals (BR-004).
 *
 *   APPROVED_FOR_RECRUITMENT ─ assign recruiter ─▶ IN_PROGRESS
 *   any working status ─ hold ─▶ ON_HOLD ─ resume ─▶ back to where it was
 *   cancel the last open position ─▶ COMPLETED (some were filled) or CANCELLED (none)
 *   COMPLETED / CANCELLED ─ close ─▶ CLOSED
 *
 * `positions_filled` is changed only by candidates joining (a later level).
 * Like every workflow action: one transaction, optimistic locking, history, audit.
 */
import type { Request } from 'express';
import {
  openPositions,
  recruitmentActionSchema,
  type CurrentUser,
  type NamedRef,
  type Page,
  type Permission,
  type RecruitmentAction,
  type RecruitmentFilter,
  type RecruitmentItem,
  type RecruitmentStatus,
  type RequisitionDetail,
} from '@hr/shared';
import { auditData } from '../audit/audit-log';
import type { PrismaClient } from '../db/client';
import type { Prisma } from '../generated/prisma/client';
import { companyDate } from '../lib/company-time';
import { businessRule, conflict, forbidden, notFound } from '../lib/errors';
import { loadCompanySettings } from '../lib/settings';
import { queueRequisitionEmail, type RequisitionTemplate } from '../notifications/outbox';
import {
  fieldError,
  summaryInclude,
  toSummary,
  type RequisitionService,
} from './requisition-service';
import { STALE_MESSAGE } from './workflow-messages';

/** Candidates may be worked on. */
const ACTIVE: RecruitmentStatus[] = ['IN_PROGRESS', 'PARTIALLY_FILLED'];
const WORKING: RecruitmentStatus[] = ['APPROVED_FOR_RECRUITMENT', ...ACTIVE];
const FINISHED: RecruitmentStatus[] = ['COMPLETED', 'CANCELLED', 'CLOSED'];

export interface RecruitmentState {
  hrStatus: string;
  recruitmentStatus: RecruitmentStatus;
  isPublished: boolean;
  vacancyCount: number;
  positionsFilled: number;
  positionsCancelled: number;
}

export const permissionFor = (action: RecruitmentAction): Permission =>
  action === 'PUBLISH' || action === 'UNPUBLISH' ? 'requisition.publish' : 'recruitment.manage';

/** What the requisition's current state allows, whoever is asking. */
function possibleActions(r: RecruitmentState): RecruitmentAction[] {
  if (r.hrStatus !== 'APPROVED') return [];
  const status = r.recruitmentStatus;
  const open = openPositions(r);
  const working = WORKING.includes(status);
  const actions: RecruitmentAction[] = [];
  if (working || status === 'ON_HOLD') actions.push('ASSIGN_RECRUITER');
  if (!r.isPublished && ACTIVE.includes(status) && open > 0) actions.push('PUBLISH');
  if (r.isPublished) actions.push('UNPUBLISH');
  if (working) actions.push('HOLD');
  if (status === 'ON_HOLD') actions.push('RESUME');
  if ((working || status === 'ON_HOLD') && open > 0) actions.push('CANCEL_POSITIONS');
  if (status === 'COMPLETED' || status === 'CANCELLED') actions.push('CLOSE');
  return actions;
}

export function recruitmentActions(r: RecruitmentState, viewer: CurrentUser): RecruitmentAction[] {
  return possibleActions(r).filter((a) => viewer.permissions.includes(permissionFor(a)));
}

const filterWhere = (filter: RecruitmentFilter, userId: string): Prisma.RequisitionWhereInput => {
  switch (filter) {
    case 'unassigned':
      return { recruiterId: null, recruitmentStatus: { in: [...WORKING, 'ON_HOLD'] } };
    case 'mine':
      return { recruiterId: userId, recruitmentStatus: { in: [...WORKING, 'ON_HOLD'] } };
    case 'active':
      return { recruitmentStatus: { in: WORKING } };
    case 'on_hold':
      return { recruitmentStatus: 'ON_HOLD' };
    case 'finished':
      return { recruitmentStatus: { in: FINISHED } };
  }
};

/** Someone who may be a recruiter: active, and allowed to manage recruitment (SRS Q4). */
const recruiterWhere: Prisma.UserWhereInput = {
  isActive: true,
  roles: {
    some: { role: { permissions: { some: { permission: { code: 'recruitment.manage' } } } } },
  },
};

export function createRecruitmentService(prisma: PrismaClient, requisitions: RequisitionService) {
  async function list(
    user: CurrentUser,
    filter: RecruitmentFilter,
    page: number,
    pageSize: number,
  ): Promise<Page<RecruitmentItem>> {
    const where: Prisma.RequisitionWhereInput = {
      hrStatus: 'APPROVED',
      ...filterWhere(filter, user.id),
    };
    const [rows, total] = await Promise.all([
      prisma.requisition.findMany({
        where,
        include: {
          ...summaryInclude,
          requester: { select: { fullName: true } },
          recruiter: { select: { fullName: true } },
        },
        orderBy:
          filter === 'finished'
            ? [{ updatedAt: 'desc' }, { requestNo: 'desc' }]
            : [{ requirementReceivedAt: 'asc' }, { requestNo: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.requisition.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        ...toSummary(r),
        requesterName: r.requester.fullName,
        recruiterName: r.recruiter?.fullName ?? null,
        positionsCancelled: r.positionsCancelled,
        isPublished: r.isPublished,
      })),
      total,
      page,
      pageSize,
    };
  }

  async function recruiters(): Promise<NamedRef[]> {
    const users = await prisma.user.findMany({
      where: recruiterWhere,
      select: { id: true, fullName: true },
      orderBy: { fullName: 'asc' },
    });
    return users.map((u) => ({ id: u.id, name: u.fullName }));
  }

  async function act(
    req: Request,
    user: CurrentUser,
    id: string,
    body: unknown,
  ): Promise<RequisitionDetail> {
    const input = recruitmentActionSchema.parse(body);

    // Permission first, before looking the requisition up: no hint whether it exists.
    if (!user.permissions.includes(permissionFor(input.action))) {
      await req.audit({
        action: 'auth.access_denied',
        entityType: 'requisition',
        outcome: 'DENIED',
        changes: { permission: permissionFor(input.action), recruitmentAction: input.action },
      });
      throw forbidden();
    }

    const current = await prisma.requisition.findUnique({ where: { id } });
    if (!current) throw notFound('Requisition not found');
    if (current.version !== input.version) throw conflict(STALE_MESSAGE);
    if (!possibleActions(current).includes(input.action)) {
      throw conflict('This is not possible in the requisition’s current status.');
    }

    const settings = await loadCompanySettings(prisma);
    const now = new Date();
    let data: Prisma.RequisitionUncheckedUpdateManyInput;
    let event: string;
    let remarks: string | null = null;
    let changes: Prisma.InputJsonObject = {};
    const emails: { template: RequisitionTemplate; to: string[] }[] = [];
    const requesterAndManager = [current.requesterId, current.managerId];

    switch (input.action) {
      case 'ASSIGN_RECRUITER': {
        const recruiter = await prisma.user.findFirst({
          where: { id: input.recruiterId, ...recruiterWhere },
          select: { id: true, fullName: true },
        });
        if (!recruiter) {
          throw fieldError([{ path: 'recruiterId', message: 'This person cannot be a recruiter' }]);
        }
        if (recruiter.id === current.recruiterId) {
          throw businessRule(`${recruiter.fullName} is already the recruiter.`);
        }
        const starts = current.recruitmentStatus === 'APPROVED_FOR_RECRUITMENT';
        data = {
          recruiterId: recruiter.id,
          ...(starts ? { recruitmentStatus: 'IN_PROGRESS' as const } : {}),
          ...(current.recruitmentStartedOn
            ? {}
            : {
                recruitmentStartedOn: new Date(`${companyDate(now, settings.timeZone)}T00:00:00Z`),
              }),
        };
        event = 'RECRUITER_ASSIGNED';
        remarks = recruiter.fullName;
        changes = { from: current.recruiterId, to: recruiter.id };
        emails.push({ template: 'RECRUITER_ASSIGNED', to: [recruiter.id] });
        break;
      }
      case 'PUBLISH':
        data = { isPublished: true, publishedAt: now, publishedById: user.id };
        event = 'PUBLISHED';
        break;
      case 'UNPUBLISH':
        data = { isPublished: false };
        event = 'UNPUBLISHED';
        break;
      case 'HOLD':
        data = { recruitmentStatus: 'ON_HOLD' };
        event = 'PUT_ON_HOLD';
        remarks = input.reason;
        break;
      case 'RESUME': {
        const status: RecruitmentStatus =
          current.positionsFilled > 0
            ? 'PARTIALLY_FILLED'
            : current.recruiterId
              ? 'IN_PROGRESS'
              : 'APPROVED_FOR_RECRUITMENT';
        data = { recruitmentStatus: status };
        event = 'RESUMED';
        break;
      }
      case 'CANCEL_POSITIONS': {
        const open = openPositions(current);
        if (input.count > open) {
          throw fieldError([
            {
              path: 'count',
              message: `Only ${open} ${open === 1 ? 'position is' : 'positions are'} still open`,
            },
          ]);
        }
        const finished = input.count === open;
        const status: RecruitmentStatus = current.positionsFilled > 0 ? 'COMPLETED' : 'CANCELLED';
        data = {
          positionsCancelled: current.positionsCancelled + input.count,
          cancellationReason: input.reason,
          ...(finished ? { recruitmentStatus: status, isPublished: false } : {}),
        };
        event = 'POSITIONS_CANCELLED';
        remarks = input.reason;
        changes = { count: input.count, openAfter: open - input.count };
        emails.push({ template: 'REQ_POSITIONS_CANCELLED', to: requesterAndManager });
        if (finished && status === 'COMPLETED') {
          emails.push({ template: 'REQ_COMPLETED', to: requesterAndManager });
        }
        break;
      }
      case 'CLOSE':
        data = {
          recruitmentStatus: 'CLOSED',
          closedAt: now,
          closedById: user.id,
          closureRemarks: input.reason,
          isPublished: false,
        };
        event = 'CLOSED';
        remarks = input.reason;
        break;
    }

    await prisma.$transaction(async (tx) => {
      const updated = await tx.requisition.updateMany({
        where: { id, version: input.version },
        data: { ...data, version: { increment: 1 } },
      });
      if (updated.count === 0) throw conflict(STALE_MESSAGE);

      await tx.requisitionHistory.create({
        data: { requisitionId: id, eventType: event, actorId: user.id, remarks, changes },
      });
      for (const email of emails) {
        await queueRequisitionEmail(tx, {
          template: email.template,
          requisitionId: id,
          // The version makes each action's emails unique (an action can happen several times).
          round: `V${input.version + 1}`,
          recipientIds: email.to,
          remarks,
        });
      }
      await tx.auditLog.create({
        data: auditData(req, {
          action: `requisition.${event.toLowerCase()}`,
          entityType: 'requisition',
          entityId: id,
          changes,
        }),
      });
    });

    return requisitions.getDetail(id, user);
  }

  return { list, recruiters, act };
}

export type RecruitmentService = ReturnType<typeof createRecruitmentService>;
