/**
 * From referral to recruitment (Module 3, R6): HR links a referral to a candidate,
 * then adds that candidate to a requisition (one "application").
 *
 * - Nothing happens by itself: HR decides (BR-014). A match warns, never blocks (BR-016).
 * - An existing candidate's details are never changed; nothing is merged.
 * - The application keeps the referral, so who referred the person is never lost.
 * - The resume stays with the referral (a document has one owner).
 */
import type { Request } from 'express';
import {
  linkCandidateSchema,
  nextReferralStatuses,
  normalizeEmail,
  processReferralSchema,
  type CandidateOption,
  type CurrentUser,
  type HrReferralDetail,
} from '@hr/shared';
import { auditData } from '../audit/audit-log';
import { contactWhere, lockIdentity } from '../candidates/candidate-identity';
import type { PrismaClient } from '../db/client';
import type { Prisma, Referral } from '../generated/prisma/client';
import { companyDate, companyYear } from '../lib/company-time';
import { AppError, businessRule, conflict } from '../lib/errors';
import { loadCompanySettings } from '../lib/settings';
import { nextNumber } from '../requisitions/request-number';
import { fieldError } from '../requisitions/requisition-service';

export const STALE = 'This referral was changed by someone else. Please reload and try again.';

/** A requisition a referral may be linked or added to: approved and still recruiting (BR-005). */
export const linkableWhere: Prisma.RequisitionWhereInput = {
  managerStatus: 'APPROVED',
  hrStatus: 'APPROVED',
  recruitmentStatus: {
    in: ['APPROVED_FOR_RECRUITMENT', 'IN_PROGRESS', 'PARTIALLY_FILLED', 'ON_HOLD'],
  },
};

type TargetOf = Pick<Referral, 'status' | 'requisitionId' | 'linkedRequisitionId'>;

/** Why an open referral cannot be added to recruitment yet; null = it can. */
export async function processBlocked(
  db: Prisma.TransactionClient | PrismaClient,
  r: TargetOf,
): Promise<string | null> {
  if (r.status === 'SUBMITTED') return 'Start the HR review first.';
  const requisitionId = r.requisitionId ?? r.linkedRequisitionId;
  if (!requisitionId) return 'Link this referral to a requisition first.';
  const target = await db.requisition.findFirst({
    where: { id: requisitionId, ...linkableWhere },
    select: { id: true },
  });
  return target ? null : 'The requisition is no longer recruiting.';
}

/** Inside the HR referral service: how to load, and how to answer. */
interface Deps {
  current: (req: Request, user: CurrentUser, id: string, version: number) => Promise<Referral>;
  detail: (user: CurrentUser, id: string) => Promise<HrReferralDetail>;
}

export function createReferralProcessing(prisma: PrismaClient, { current, detail }: Deps) {
  async function candidateOptions(search: string): Promise<CandidateOption[]> {
    const digits = search.replace(/\D/g, '');
    return prisma.candidate.findMany({
      where: {
        OR: [
          { fullName: { contains: search, mode: 'insensitive' } },
          { candidateNo: { contains: search, mode: 'insensitive' } },
          { emailNormalized: { contains: normalizeEmail(search) } },
          ...(digits.length >= 4 ? [{ phoneNormalized: { contains: digits } }] : []),
        ],
      },
      select: { id: true, candidateNo: true, fullName: true, email: true, phone: true },
      orderBy: { fullName: 'asc' },
      take: 20,
    });
  }

  /** Open, and not added to recruitment yet. After that, the links are fixed. */
  async function refuseIfFixed(r: Referral) {
    if (nextReferralStatuses(r.status).length === 0) throw conflict('This referral is closed.');
    if ((await prisma.candidateRequisition.count({ where: { referralId: r.id } })) > 0) {
      throw conflict('This referral was already added to recruitment.');
    }
  }

  async function hiddenNote(
    tx: Prisma.TransactionClient,
    r: Referral,
    user: CurrentUser,
    remarks: string,
  ) {
    await tx.referralStatusHistory.create({
      data: {
        referralId: r.id,
        fromStatus: r.status,
        toStatus: r.status,
        changedById: user.id,
        remarks,
        visibleToReferrer: false,
      },
    });
  }

  async function linkCandidate(req: Request, user: CurrentUser, id: string, body: unknown) {
    const input = linkCandidateSchema.parse(body);
    const r = await current(req, user, id, input.version);
    await refuseIfFixed(r);
    if (r.linkedCandidateId === input.candidateId) throw businessRule('Nothing to change.');
    await prisma.$transaction(async (tx) => {
      let note = 'Link to candidate removed';
      if (input.candidateId) {
        const candidate = await tx.candidate.findUnique({
          where: { id: input.candidateId },
          select: { candidateNo: true },
        });
        if (!candidate) {
          throw fieldError([{ path: 'candidateId', message: 'Candidate not found' }]);
        }
        note = `Linked to candidate ${candidate.candidateNo}`;
      }
      const updated = await tx.referral.updateMany({
        where: { id, version: input.version },
        data: {
          linkedCandidateId: input.candidateId,
          linkedById: input.candidateId ? user.id : null,
          linkedAt: input.candidateId ? new Date() : null,
          version: { increment: 1 },
        },
      });
      if (updated.count === 0) throw conflict(STALE);
      await hiddenNote(tx, r, user, note);
      await tx.auditLog.create({
        data: auditData(req, {
          action: 'referral.candidate_linked',
          entityType: 'referral',
          entityId: id,
          changes: { from: r.linkedCandidateId, to: input.candidateId },
        }),
      });
    });
    return detail(user, id);
  }

  /** The linked candidate (or a new one) applies to the requisition. All or nothing. */
  async function process(req: Request, user: CurrentUser, id: string, body: unknown) {
    const input = processReferralSchema.parse(body);
    const r = await current(req, user, id, input.version);
    await refuseIfFixed(r);
    const { timeZone } = await loadCompanySettings(prisma);
    const now = new Date();

    await prisma.$transaction(async (tx) => {
      const requisitionId = r.requisitionId ?? r.linkedRequisitionId;
      // Locked: it must not be closed or cancelled between this check and the save.
      if (requisitionId) {
        await tx.$queryRaw`SELECT 1 FROM requisitions WHERE id = ${requisitionId}::uuid FOR SHARE`;
      }
      const blocked = await processBlocked(tx, r);
      if (blocked || !requisitionId) throw businessRule(blocked ?? 'Link a requisition first.');
      const updated = await tx.referral.updateMany({
        where: { id, version: input.version },
        data: { version: { increment: 1 } },
      });
      if (updated.count === 0) throw conflict(STALE);

      const source = await tx.candidateSource.findUniqueOrThrow({
        where: { code: 'EMPLOYEE_REFERRAL' },
        select: { id: true },
      });
      const candidate = r.linkedCandidateId
        ? await tx.candidate.findUniqueOrThrow({
            where: { id: r.linkedCandidateId },
            select: { id: true, candidateNo: true },
          })
        : await createCandidate(tx, source.id);

      // Locked: two referrals of one person must not both be added to one requisition.
      await tx.$queryRaw`SELECT 1 FROM candidates WHERE id = ${candidate.id}::uuid FOR UPDATE`;
      const target = await tx.requisition.findUniqueOrThrow({
        where: { id: requisitionId },
        select: { requestNo: true, recruiterId: true },
      });
      const already = await tx.candidateRequisition.findUnique({
        where: { candidateId_requisitionId: { candidateId: candidate.id, requisitionId } },
        select: { id: true },
      });
      if (already) {
        throw businessRule(
          `${candidate.candidateNo} is already being considered for ${target.requestNo}.`,
        );
      }
      const application = await tx.candidateRequisition.create({
        data: {
          candidateId: candidate.id,
          requisitionId,
          referralId: id,
          sourceId: source.id,
          recruiterId: target.recruiterId,
          createdById: user.id,
        },
      });
      await hiddenNote(
        tx,
        r,
        user,
        `Added to ${target.requestNo} as candidate ${candidate.candidateNo}`,
      );
      await tx.auditLog.create({
        data: auditData(req, {
          action: 'application.created',
          entityType: 'application',
          entityId: application.id,
          changes: { candidateId: candidate.id, requisitionId, referralId: id },
        }),
      });
    });
    return detail(user, id);

    async function createCandidate(tx: Prisma.TransactionClient, sourceId: string) {
      await lockIdentity(tx, r);
      const match = await tx.candidate.findFirst({
        where: { OR: contactWhere(r) },
        select: { candidateNo: true },
        orderBy: { createdAt: 'desc' },
      });
      if (match && !input.confirmNewPerson) {
        throw new AppError(
          409,
          'DUPLICATE_WARNING',
          `A candidate with this phone or email already exists (${match.candidateNo}). Link that candidate, or confirm that this is a different person.`,
        );
      }
      const years = r.experienceYears;
      const band = years
        ? await tx.experienceBand.findFirst({
            where: {
              isActive: true,
              minYears: { lte: years },
              OR: [{ maxYears: null }, { maxYears: { gt: years } }],
            },
            orderBy: { sortOrder: 'asc' },
            select: { id: true },
          })
        : null;
      const created = await tx.candidate.create({
        data: {
          candidateNo: await nextNumber(tx, 'CAN', companyYear(now, timeZone)),
          fullName: r.candidateName,
          email: r.email,
          emailNormalized: r.emailNormalized,
          phone: r.phone,
          phoneNormalized: r.phoneNormalized,
          domainId: r.domainId,
          totalExperienceYears: years,
          experienceBandId: band?.id ?? null,
          currentDesignation: r.currentDesignation,
          sourceId,
          // The day the employee referred them, on the company's calendar.
          receivedDate: new Date(companyDate(r.createdAt, timeZone)),
          origin: 'REFERRAL',
          createdById: user.id,
        },
      });
      await tx.referral.update({
        where: { id },
        data: { linkedCandidateId: created.id, linkedById: user.id, linkedAt: now },
      });
      await tx.auditLog.create({
        data: auditData(req, {
          action: 'candidate.created',
          entityType: 'candidate',
          entityId: created.id,
          changes: {
            candidateNo: created.candidateNo,
            referralId: id,
            duplicateOf: match?.candidateNo ?? null,
          },
        }),
      });
      return created;
    }
  }

  return { candidateOptions, linkCandidate, process };
}
