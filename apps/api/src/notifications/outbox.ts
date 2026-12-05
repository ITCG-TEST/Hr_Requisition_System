/**
 * Queue requisition emails in the transactional OUTBOX (design §12, SRS §5.6).
 *
 * Nothing is sent here. A row is written in the SAME transaction as the
 * business action, so an email can never be lost, and never sent for an action
 * that failed. The email worker (Level 11) sends the rows and retries failures.
 *
 * `eventKey` is unique: template + requisition + review round + recipient. A
 * retried or double-clicked action can therefore never queue the same email twice.
 */
import type { Prisma } from '../generated/prisma/client';

export type RequisitionTemplate =
  | 'REQ_SUBMITTED'
  | 'REQ_MANAGER_APPROVED'
  | 'REQ_MANAGER_REJECTED'
  | 'REQ_CHANGES_REQUESTED'
  | 'REQ_HR_APPROVED'
  | 'REQ_HR_REJECTED'
  | 'REQ_HR_CLARIFICATION'
  | 'REQ_RESUBMITTED_TO_HR'
  | 'RECRUITER_ASSIGNED'
  | 'REQ_CANCELLED'
  | 'REQ_POSITIONS_CANCELLED'
  | 'REQ_COMPLETED'
  | 'CANDIDATE_JOINED';

export async function queueRequisitionEmail(
  tx: Prisma.TransactionClient,
  options: {
    template: RequisitionTemplate;
    requisitionId: string;
    /** Review round, e.g. "M2" = manager round 2. Part of the de-duplication key. */
    round: string;
    recipientIds: string[];
    remarks?: string | null;
    /** More values for the template (e.g. the candidate who joined). */
    extra?: Prisma.InputJsonObject;
  },
) {
  const r = await tx.requisition.findUniqueOrThrow({
    where: { id: options.requisitionId },
    select: {
      id: true,
      requestNo: true,
      vacancyCount: true,
      priority: true,
      jobRole: { select: { name: true } },
      requester: { select: { fullName: true } },
      manager: { select: { fullName: true } },
    },
  });
  const recipients = await tx.user.findMany({
    where: { id: { in: options.recipientIds }, isActive: true },
    select: { id: true, email: true, fullName: true },
  });

  for (const recipient of recipients) {
    await tx.notificationOutbox.create({
      data: {
        eventKey: `${options.template}:${r.id}:${options.round}:${recipient.id}`,
        templateCode: options.template,
        recipientEmail: recipient.email,
        recipientUserId: recipient.id,
        relatedEntityType: 'requisition',
        relatedEntityId: r.id,
        payload: {
          requestNo: r.requestNo,
          jobRole: r.jobRole.name,
          vacancyCount: r.vacancyCount,
          priority: r.priority,
          requesterName: r.requester.fullName,
          managerName: r.manager.fullName,
          recipientName: recipient.fullName,
          remarks: options.remarks ?? null,
          path: `/requisitions/${r.id}`,
          ...options.extra,
        },
      },
    });
  }
}

/** The same outbox for anything that is not a requisition (e.g. a referral). */
export async function queueEmail(
  tx: Prisma.TransactionClient,
  options: {
    template: 'REFERRAL_SUBMITTED' | 'REFERRAL_STATUS_UPDATED' | 'INTERVIEW_SCHEDULED';
    entityType: string;
    entityId: string;
    /** Part of the de-duplication key, as for requisitions. */
    round: string;
    recipientIds: string[];
    payload: Prisma.InputJsonObject;
  },
) {
  const recipients = await tx.user.findMany({
    where: { id: { in: options.recipientIds }, isActive: true },
    select: { id: true, email: true, fullName: true },
  });
  for (const recipient of recipients) {
    await tx.notificationOutbox.create({
      data: {
        eventKey: `${options.template}:${options.entityId}:${options.round}:${recipient.id}`,
        templateCode: options.template,
        recipientEmail: recipient.email,
        recipientUserId: recipient.id,
        relatedEntityType: options.entityType,
        relatedEntityId: options.entityId,
        payload: { ...options.payload, recipientName: recipient.fullName },
      },
    });
  }
}

/** Every active user holding a permission (e.g. all HR users for the HR queue). */
export async function activeUserIdsWithPermission(
  tx: Prisma.TransactionClient,
  permission: string,
) {
  const users = await tx.user.findMany({
    where: {
      isActive: true,
      roles: { some: { role: { permissions: { some: { permission: { code: permission } } } } } },
    },
    select: { id: true },
  });
  return users.map((u) => u.id);
}
