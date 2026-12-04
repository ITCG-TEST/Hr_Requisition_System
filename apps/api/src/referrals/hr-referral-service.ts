/**
 * HR's side of referrals (Module 3, R4): list, details with possible duplicates,
 * status, internal notes, linking a general referral to a requisition, resume.
 * Linking to candidates and adding to recruitment: referral-processing.ts (R6).
 *
 * What the employee submitted, and who referred, is never changed here.
 * Nobody handles a referral they submitted themselves (D-021): another HR user must.
 */
import type { Request } from 'express';
import {
  hrReferralNoteSchema,
  hrReferralStatusSchema,
  linkRequisitionSchema,
  nextReferralStatuses,
  normalizeEmail,
  type CurrentUser,
  type HrReferral,
  type HrReferralDetail,
  type HrReferralQuery,
  type Page,
  type RequisitionOption,
} from '@hr/shared';
import { auditData } from '../audit/audit-log';
import { contactWhere, matchedOn, type Contact } from '../candidates/candidate-identity';
import type { PrismaClient } from '../db/client';
import type { Prisma } from '../generated/prisma/client';
import { businessRule, conflict, forbidden, notFound } from '../lib/errors';
import { loadCompanySettings } from '../lib/settings';
import { queueEmail } from '../notifications/outbox';
import { fieldError } from '../requisitions/requisition-service';
import { sameDocument } from '../storage/office-files';
import type { FileStorage } from '../storage/storage';
import { timelineOf } from './referral-timeline';
import {
  createReferralProcessing,
  linkableWhere,
  processBlocked,
  STALE,
} from './referral-processing';

/** Referrals that no longer count as "the same person is being considered". */
const ENDED = ['REJECTED', 'WITHDRAWN'] as const;

const listInclude = {
  domain: { select: { name: true } },
  referrer: { select: { fullName: true } },
  requisition: { select: { requestNo: true, jobRole: { select: { name: true } } } },
  linkedRequisition: {
    select: { id: true, requestNo: true, jobRole: { select: { name: true } } },
  },
} satisfies Prisma.ReferralInclude;
type ListRow = Prisma.ReferralGetPayload<{ include: typeof listInclude }>;

export function createHrReferralService(prisma: PrismaClient, storage: FileStorage) {
  /** Which of these referrals match a candidate or another live referral. */
  async function withPossibleDuplicate(
    rows: (Contact & { id: string })[],
    seesCandidates: boolean,
  ) {
    const emails = rows.flatMap((r) => r.emailNormalized ?? []);
    const phones = rows.flatMap((r) => r.phoneNormalized ?? []);
    const where = {
      OR: [{ emailNormalized: { in: emails } }, { phoneNormalized: { in: phones } }],
    };
    const select = { id: true, emailNormalized: true, phoneNormalized: true } as const;
    const [candidates, referrals] = await Promise.all([
      seesCandidates ? prisma.candidate.findMany({ where, select }) : [],
      prisma.referral.findMany({ where: { ...where, status: { notIn: [...ENDED] } }, select }),
    ]);
    return new Set(
      rows
        .filter(
          (r) =>
            candidates.some((c) => matchedOn(r, c).length > 0) ||
            referrals.some((o) => o.id !== r.id && matchedOn(r, o).length > 0),
        )
        .map((r) => r.id),
    );
  }

  const toItem = (r: ListRow, possibleDuplicate: boolean): HrReferral => ({
    id: r.id,
    referralNo: r.referralNo,
    candidateName: r.candidateName,
    phone: r.phone ?? '',
    email: r.email ?? '',
    domain: r.domain?.name ?? '',
    position: r.requisition?.jobRole.name ?? r.linkedRequisition?.jobRole.name ?? null,
    requestNo: r.requisition?.requestNo ?? r.linkedRequisition?.requestNo ?? null,
    category: r.category,
    status: r.status,
    referrerName: r.referrer.fullName,
    submittedAt: r.createdAt.toISOString(),
    possibleDuplicate,
  });

  async function list(user: CurrentUser, query: HrReferralQuery): Promise<Page<HrReferral>> {
    const search = query.search;
    const digits = search?.replace(/\D/g, '') ?? '';
    const where: Prisma.ReferralWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.category ? { category: query.category } : {}),
      ...(query.domainId ? { domainId: query.domainId } : {}),
      ...(search
        ? {
            OR: [
              { candidateName: { contains: search, mode: 'insensitive' } },
              { referralNo: { contains: search, mode: 'insensitive' } },
              { emailNormalized: { contains: normalizeEmail(search) } },
              { referrer: { fullName: { contains: search, mode: 'insensitive' } } },
              // "98765 43210" finds the stored 919876543210.
              ...(digits.length >= 4 ? [{ phoneNormalized: { contains: digits } }] : []),
            ],
          }
        : {}),
    };
    const direction = query.sort === 'oldest' ? 'asc' : 'desc';
    const [rows, total] = await Promise.all([
      prisma.referral.findMany({
        where,
        include: listInclude,
        orderBy: [{ createdAt: direction }, { referralNo: direction }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      prisma.referral.count({ where }),
    ]);
    const duplicates = await withPossibleDuplicate(
      rows,
      user.permissions.includes('candidate.manage'),
    );
    return {
      items: rows.map((r) => toItem(r, duplicates.has(r.id))),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async function requisitionOptions(): Promise<RequisitionOption[]> {
    const rows = await prisma.requisition.findMany({
      where: linkableWhere,
      select: {
        id: true,
        requestNo: true,
        jobRole: { select: { name: true } },
        location: { select: { name: true } },
      },
      orderBy: { requestNo: 'desc' },
    });
    return rows.map((r) => ({
      id: r.id,
      name: `${r.requestNo} · ${r.jobRole.name} · ${r.location.name}`,
    }));
  }

  // -------------------------------------------------------------------------
  async function detail(user: CurrentUser, id: string): Promise<HrReferralDetail> {
    const r = await prisma.referral.findUnique({
      where: { id },
      include: {
        ...listInclude,
        linkedCandidate: { select: { id: true, candidateNo: true, fullName: true } },
        applications: {
          select: {
            createdAt: true,
            candidate: { select: { candidateNo: true } },
            requisition: { select: { requestNo: true } },
          },
          orderBy: { createdAt: 'asc' },
          take: 1,
        },
        preferredLocations: { select: { location: { select: { name: true } } } },
        statusHistory: {
          orderBy: { changedAt: 'asc' },
          include: { changedBy: { select: { fullName: true } } },
        },
        documents: {
          where: { documentType: 'REFERRAL_RESUME', deletedAt: null },
          select: { originalFileName: true, sizeBytes: true },
        },
      },
    });
    if (!r) throw notFound('Referral not found');

    const contacts = contactWhere(r);
    const [candidates, others] = await Promise.all([
      // Candidate details only for someone allowed to work with candidates.
      user.permissions.includes('candidate.manage') && contacts.length > 0
        ? prisma.candidate.findMany({
            where: { OR: contacts },
            select: {
              id: true,
              candidateNo: true,
              fullName: true,
              email: true,
              phone: true,
              emailNormalized: true,
              phoneNormalized: true,
            },
            orderBy: { createdAt: 'desc' },
            take: 20,
          })
        : [],
      contacts.length > 0
        ? prisma.referral.findMany({
            where: { id: { not: id }, OR: contacts },
            select: {
              id: true,
              referralNo: true,
              candidateName: true,
              status: true,
              createdAt: true,
              emailNormalized: true,
              phoneNormalized: true,
              referrer: { select: { fullName: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 20,
          })
        : [],
    ]);
    const isOwn = r.referrerId === user.id;
    const nextStatuses = isOwn ? [] : nextReferralStatuses(r.status);
    const seesCandidates = !isOwn && user.permissions.includes('candidate.manage');
    const application = r.applications[0];
    const changeable = nextStatuses.length > 0 && !application;
    const live = others.some((o) => !(ENDED as readonly string[]).includes(o.status));

    return {
      ...toItem(r, candidates.length > 0 || live),
      version: r.version,
      isOwn,
      currentDesignation: r.currentDesignation,
      experienceYears: r.experienceYears?.toNumber() ?? 0,
      preferredLocations: r.preferredLocations.map((p) => p.location.name).sort(),
      skills: r.skills,
      remarks: r.remarks,
      consent: {
        text: r.consentText,
        version: r.consentTextVersion,
        at: r.consentAt.toISOString(),
      },
      resume: r.documents[0]
        ? { fileName: r.documents[0].originalFileName, sizeBytes: r.documents[0].sizeBytes }
        : null,
      linkedRequisition: r.linkedRequisition
        ? {
            id: r.linkedRequisition.id,
            name: `${r.linkedRequisition.requestNo} · ${r.linkedRequisition.jobRole.name}`,
          }
        : null,
      nextStatuses,
      canLinkRequisition: r.category === 'GENERAL' && changeable,
      linkedCandidate: seesCandidates ? r.linkedCandidate : null,
      application:
        seesCandidates && application
          ? {
              requestNo: application.requisition?.requestNo ?? null,
              candidateNo: application.candidate.candidateNo,
              addedAt: application.createdAt.toISOString(),
            }
          : null,
      canProcess: seesCandidates && changeable,
      processBlocked: seesCandidates && changeable ? await processBlocked(prisma, r) : null,
      timeline: timelineOf(
        r.createdAt,
        r.statusHistory,
        new Date(),
        (await loadCompanySettings(prisma)).timeZone,
      ),
      // A referrer never sees HR's notes and remarks, even when they work in HR.
      history: r.statusHistory
        .filter((h) => !isOwn || h.visibleToReferrer)
        .map((h) => ({
          status: h.toStatus,
          /** A note or link change: the status stayed the same. */
          isNote: h.fromStatus === h.toStatus,
          by: h.changedBy?.fullName ?? null,
          remarks: isOwn ? null : h.remarks,
          at: h.changedAt.toISOString(),
        })),
      matches: {
        candidates: candidates.map((c) => ({
          id: c.id,
          candidateNo: c.candidateNo,
          fullName: c.fullName,
          email: c.email,
          phone: c.phone,
          matchedOn: matchedOn(r, c),
        })),
        referrals: others.map((o) => ({
          id: o.id,
          referralNo: o.referralNo,
          candidateName: o.candidateName,
          referrerName: o.referrer.fullName,
          status: o.status,
          submittedAt: o.createdAt.toISOString(),
          matchedOn: matchedOn(r, o),
        })),
      },
    };
  }

  /** The referral as it is now, refusing its own referrer and an out-of-date screen. */
  async function current(req: Request, user: CurrentUser, id: string, version: number) {
    const r = await prisma.referral.findUnique({ where: { id } });
    if (!r) throw notFound('Referral not found');
    if (r.referrerId === user.id) {
      await req.audit({
        action: 'referral.own_handling_denied',
        entityType: 'referral',
        entityId: id,
        outcome: 'DENIED',
      });
      throw forbidden('You submitted this referral, so another HR user must handle it.');
    }
    if (r.version !== version) throw conflict(STALE);
    return r;
  }

  async function changeStatus(req: Request, user: CurrentUser, id: string, body: unknown) {
    const input = hrReferralStatusSchema.parse(body);
    const r = await current(req, user, id, input.version);
    if (!nextReferralStatuses(r.status).includes(input.status)) {
      throw conflict('This status change is not possible from the current status.');
    }
    await prisma.$transaction(async (tx) => {
      const updated = await tx.referral.updateMany({
        where: { id, version: input.version, status: r.status },
        data: {
          status: input.status,
          version: { increment: 1 },
          ...(input.remarks ? { hrRemarks: input.remarks } : {}),
        },
      });
      if (updated.count === 0) throw conflict(STALE);
      await tx.referralStatusHistory.create({
        data: {
          referralId: id,
          fromStatus: r.status,
          toStatus: input.status,
          changedById: user.id,
          // The referrer sees the status and date only, never these remarks.
          remarks: input.remarks || null,
        },
      });
      await queueEmail(tx, {
        template: 'REFERRAL_STATUS_UPDATED',
        entityType: 'referral',
        entityId: id,
        round: `V${input.version + 1}`,
        recipientIds: [r.referrerId],
        payload: {
          referralNo: r.referralNo,
          candidateName: r.candidateName,
          status: input.status,
          path: `/referrals/${id}`,
        },
      });
      await tx.auditLog.create({
        data: auditData(req, {
          action: 'referral.status_changed',
          entityType: 'referral',
          entityId: id,
          changes: { from: r.status, to: input.status },
        }),
      });
    });
    return detail(user, id);
  }

  async function addNote(req: Request, user: CurrentUser, id: string, body: unknown) {
    const input = hrReferralNoteSchema.parse(body);
    const r = await current(req, user, id, input.version);
    await prisma.$transaction(async (tx) => {
      const updated = await tx.referral.updateMany({
        where: { id, version: input.version },
        data: { hrRemarks: input.note, version: { increment: 1 } },
      });
      if (updated.count === 0) throw conflict(STALE);
      // Append-only: notes are never overwritten. Hidden from the referrer.
      await tx.referralStatusHistory.create({
        data: {
          referralId: id,
          fromStatus: r.status,
          toStatus: r.status,
          changedById: user.id,
          remarks: input.note,
          visibleToReferrer: false,
        },
      });
      await tx.auditLog.create({
        data: auditData(req, {
          action: 'referral.note_added',
          entityType: 'referral',
          entityId: id,
        }),
      });
    });
    return detail(user, id);
  }

  async function linkRequisition(req: Request, user: CurrentUser, id: string, body: unknown) {
    const input = linkRequisitionSchema.parse(body);
    const r = await current(req, user, id, input.version);
    if (r.category !== 'GENERAL') {
      throw businessRule('This referral already belongs to the vacancy the employee chose.');
    }
    if (nextReferralStatuses(r.status).length === 0) {
      throw conflict('This referral is closed.');
    }
    if (r.linkedRequisitionId === input.requisitionId) {
      throw businessRule('Nothing to change.');
    }
    if ((await prisma.candidateRequisition.count({ where: { referralId: id } })) > 0) {
      throw conflict('This referral was already added to recruitment.');
    }
    await prisma.$transaction(async (tx) => {
      let note = 'Link to requisition removed';
      if (input.requisitionId) {
        // Lock it: it must not be cancelled between this check and the save.
        await tx.$queryRaw`SELECT 1 FROM requisitions WHERE id = ${input.requisitionId}::uuid FOR SHARE`;
        const target = await tx.requisition.findFirst({
          where: { id: input.requisitionId, ...linkableWhere },
          select: { requestNo: true },
        });
        if (!target) {
          throw fieldError([
            {
              path: 'requisitionId',
              message: 'Only an approved requisition that is still recruiting can be linked',
            },
          ]);
        }
        note = `Linked to ${target.requestNo}`;
      }
      const updated = await tx.referral.updateMany({
        where: { id, version: input.version },
        data: { linkedRequisitionId: input.requisitionId, version: { increment: 1 } },
      });
      if (updated.count === 0) throw conflict(STALE);
      await tx.referralStatusHistory.create({
        data: {
          referralId: id,
          fromStatus: r.status,
          toStatus: r.status,
          changedById: user.id,
          remarks: note,
          visibleToReferrer: false,
        },
      });
      await tx.auditLog.create({
        data: auditData(req, {
          action: 'referral.requisition_linked',
          entityType: 'referral',
          entityId: id,
          changes: { from: r.linkedRequisitionId, to: input.requisitionId },
        }),
      });
    });
    return detail(user, id);
  }

  /** The resume, only if it is still exactly the file that was submitted. Audited. */
  async function resume(req: Request, id: string) {
    const doc = await prisma.document.findFirst({
      where: { referralId: id, documentType: 'REFERRAL_RESUME', deletedAt: null },
    });
    if (!doc) throw notFound('Resume not found');
    const content = await storage.read(doc.storageItemId).catch((err: unknown) => {
      req.log.error({ err, documentId: doc.id }, 'Resume could not be read');
      throw notFound('The resume file could not be found. Please contact IT support.');
    });
    if (!sameDocument(content, doc.storedFileName, doc.sha256)) {
      req.log.error({ documentId: doc.id }, 'Stored resume differs from what was submitted');
      await req.audit({
        action: 'referral.resume_tampered',
        entityType: 'referral',
        entityId: id,
        outcome: 'FAILED',
      });
      throw conflict('This file was changed after it was submitted. Please contact IT support.');
    }
    await req.audit({
      action: 'referral.resume_downloaded',
      entityType: 'referral',
      entityId: id,
      changes: { documentId: doc.id },
    });
    return { content, fileName: doc.storedFileName, mimeType: doc.mimeType };
  }

  return {
    list,
    requisitionOptions,
    detail,
    changeStatus,
    addNote,
    linkRequisition,
    resume,
    ...createReferralProcessing(prisma, { current, detail }),
  };
}

export type HrReferralService = ReturnType<typeof createHrReferralService>;
