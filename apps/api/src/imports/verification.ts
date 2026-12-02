/**
 * Verifying imported rows (Module 2, D4). Only here does an old row become real
 * records (decision J):
 *
 *   APPROVE  a new candidate (CAN-…), with the old application and what the file says
 *            about screening, interviews, follow-up and joining
 *   LINK     the same, for an existing candidate, who is never changed, except fields
 *            HR chooses to fill where the candidate has nothing
 *   REJECT   with a reason
 *
 * Nothing is invented: unknown dates stay unknown, an empty decision is "Not recorded",
 * old decisions have no decision-maker, and an old "joined" never fills a position.
 * One transaction per row; each decision is in the row's history (append-only).
 */
import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import {
  verificationQuerySchema,
  verifyBulkSchema,
  verifyDecisionSchema,
  type BulkResult,
  type CopyableField,
  type CurrentUser,
  type ImportIssue,
  type Page,
  type VerificationItem,
  type VerificationQuery,
  type VerificationStatus,
} from '@hr/shared';
import { auditData } from '../audit/audit-log';
import { contactWhere, lockIdentity } from '../candidates/candidate-identity';
import type { PrismaClient } from '../db/client';
import { Prisma } from '../generated/prisma/client';
import { companyYear } from '../lib/company-time';
import { AppError, businessRule, conflict, notFound } from '../lib/errors';
import { loadCompanySettings } from '../lib/settings';
import { nextNumber } from '../requisitions/request-number';
import { fieldError } from '../requisitions/requisition-service';
import { duplicateSql, type StoredMapped } from './import-service';

const STALE = 'This row was changed by someone else. Please reload and try again.';
const OLD_DATA = 'NOT_RECORDED_OLD_DATA';
const NEW_STATUS = { APPROVE: 'APPROVED', LINK: 'DUPLICATE_LINKED', REJECT: 'REJECTED' } as const;

/** An old date has no time: noon in India keeps it the same day everywhere nearby. */
const oldMoment = (date: string) => new Date(`${date}T12:00:00+05:30`);
const day = (date: string) => new Date(`${date}T00:00:00Z`);

type Decision = {
  decision: 'APPROVE' | 'LINK' | 'REJECT';
  version: number;
  candidateId?: string | undefined;
  confirmNewPerson: boolean;
  copyEmpty: CopyableField[];
  remarks?: string | undefined;
};

export function createVerification(prisma: PrismaClient) {
  // -------------------------------------------------------------------------
  async function list(query: VerificationQuery): Promise<Page<VerificationItem>> {
    const search = query.search;
    const digits = search?.replace(/\D/g, '') ?? '';
    const where = Prisma.sql`
      b.status = 'IMPORTED' AND r.row_action <> 'SKIP'
      AND r.verification_status = ${query.status}::verification_status
      ${query.batchId ? Prisma.sql`AND r.batch_id = ${query.batchId}::uuid` : Prisma.empty}
      ${
        search
          ? Prisma.sql`AND (r.mapped_data->>'fullName' ILIKE ${`%${search}%`}
              OR r.email_normalized LIKE ${`%${search.toLowerCase()}%`}
              ${digits.length >= 4 ? Prisma.sql`OR r.phone_normalized LIKE ${`%${digits}%`}` : Prisma.empty})`
          : Prisma.empty
      }`;
    const [found, [count]] = await Promise.all([
      prisma.$queryRaw<{ id: string; dup: boolean }[]>`
        WITH page AS MATERIALIZED (
          SELECT r.id FROM import_records r JOIN import_batches b ON b.id = r.batch_id
           WHERE ${where}
           ORDER BY b.confirmed_at, r.row_number
           LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize})
        SELECT r.id, ${duplicateSql} AS dup FROM import_records r JOIN page ON page.id = r.id`,
      prisma.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM import_records r JOIN import_batches b ON b.id = r.batch_id
         WHERE ${where}`,
    ]);
    const rows = await prisma.importRecord.findMany({
      where: { id: { in: found.map((f) => f.id) } },
      include: {
        batch: { select: { originalFileName: true, confirmedAt: true } },
        verifiedBy: { select: { fullName: true } },
        resultingCandidate: { select: { id: true, candidateNo: true, fullName: true } },
      },
    });
    rows.sort(
      (a, b) =>
        (a.batch.confirmedAt?.getTime() ?? 0) - (b.batch.confirmedAt?.getTime() ?? 0) ||
        a.rowNumber - b.rowNumber,
    );
    return {
      items: rows.map((r) => {
        const m = r.mappedData as unknown as StoredMapped;
        return {
          id: r.id,
          batchId: r.batchId,
          fileName: r.batch.originalFileName,
          rowNumber: r.rowNumber,
          version: r.version,
          fullName: m.fullName,
          phone: m.phone,
          email: m.email,
          jobRole: m.jobRole,
          receivedDate: m.receivedDate,
          action: r.rowAction,
          possibleDuplicate: found.find((f) => f.id === r.id)?.dup ?? false,
          sameAsRow: m.sameAs?.rowNumber ?? null,
          status: r.verificationStatus,
          verifiedBy: r.verifiedBy?.fullName ?? null,
          verifiedAt: r.verifiedAt?.toISOString() ?? null,
          remarks: r.verificationRemarks,
          candidate: r.resultingCandidate,
        };
      }),
      total: count?.n ?? 0,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Where the row's import is, for the screens. */
  async function batchOfRow(rowId: string) {
    const row = await prisma.importRecord.findUnique({
      where: { id: rowId },
      select: { batchId: true },
    });
    if (!row) throw notFound('Row not found');
    return row.batchId;
  }

  // -------------------------------------------------------------------------
  /** One decision on one row, in its own transaction. */
  async function decideOne(
    req: Request,
    user: CurrentUser,
    rowId: string,
    input: Decision,
    bulkOperationId: string | null,
  ): Promise<{ status: VerificationStatus; candidateNo: string | null }> {
    const { timeZone } = await loadCompanySettings(prisma);
    return prisma.$transaction(
      async (tx) => {
        // Locked first: a second decision on this row waits, then finds it already decided.
        await tx.$queryRaw`SELECT 1 FROM import_records WHERE id = ${rowId}::uuid FOR UPDATE`;
        const r = await tx.importRecord.findUnique({
          where: { id: rowId },
          include: { batch: { select: { status: true } } },
        });
        if (!r) throw notFound('Row not found');
        if (r.batch.status !== 'IMPORTED') {
          throw businessRule(
            'This import is not confirmed yet: rows are verified after confirming.',
          );
        }
        if (r.rowAction === 'SKIP') throw businessRule('This row was left out of the import.');
        if (r.verificationStatus !== 'PENDING') throw conflict('This row is already verified.');
        if (r.version !== input.version) throw conflict(STALE);
        const issues = r.validationErrors as unknown as ImportIssue[];
        if (input.decision !== 'REJECT' && issues.some((i) => i.severity === 'error')) {
          throw businessRule('This row still has problems. Correct them or reject the row.');
        }
        const m = r.mappedData as unknown as StoredMapped;
        let candidate: { id: string; candidateNo: string } | null = null;
        // "Same person as row N" (D5A): approving links to the candidate made from row N.
        let eff = input;
        if (input.decision === 'APPROVE' && m.sameAs) {
          const first = await tx.importRecord.findUnique({
            where: { id: m.sameAs.id },
            select: { verificationStatus: true, rowAction: true, resultingCandidateId: true },
          });
          if (first && first.rowAction !== 'SKIP') {
            if (first.verificationStatus === 'PENDING') {
              throw businessRule(
                `Same person as row ${m.sameAs.rowNumber}: verify row ${m.sameAs.rowNumber} first.`,
              );
            }
            if (first.resultingCandidateId) {
              eff = {
                ...input,
                decision: 'LINK',
                candidateId: first.resultingCandidateId,
                copyEmpty: [],
              };
            }
          }
        }

        if (eff.decision === 'LINK') {
          const found = await tx.candidate.findUnique({ where: { id: eff.candidateId! } });
          if (!found) throw fieldError([{ path: 'candidateId', message: 'Candidate not found' }]);
          // Locked: two rows of one person must not both write into the candidate at once.
          await tx.$queryRaw`SELECT 1 FROM candidates WHERE id = ${found.id}::uuid FOR UPDATE`;
          candidate = found;
          await fillEmpty(tx, req, found, m, r, eff.copyEmpty);
        }
        if (eff.decision === 'APPROVE') {
          const contact = {
            emailNormalized: r.emailNormalized,
            phoneNormalized: r.phoneNormalized,
          };
          await lockIdentity(tx, contact);
          const where = contactWhere(contact);
          const known = where.length
            ? await tx.candidate.findFirst({ where: { OR: where }, select: { candidateNo: true } })
            : null;
          if (known && !eff.confirmNewPerson) {
            throw new AppError(
              409,
              'DUPLICATE_WARNING',
              `A candidate with this phone or email already exists (${known.candidateNo}). Link to that candidate, or confirm that this is a different person.`,
            );
          }
          candidate = await createCandidate(tx, m, r, user, timeZone);
          await tx.auditLog.create({
            data: auditData(req, {
              action: 'candidate.created',
              entityType: 'candidate',
              entityId: candidate.id,
              changes: {
                candidateNo: candidate.candidateNo,
                importRecordId: r.id,
                sameContactAs: known?.candidateNo ?? null,
              },
            }),
          });
        }
        if (candidate) await createHistory(tx, candidate.id, m, r.id, user);

        const status = NEW_STATUS[eff.decision];
        const updated = await tx.importRecord.updateMany({
          where: { id: rowId, version: eff.version, verificationStatus: 'PENDING' },
          data: {
            verificationStatus: status,
            verifiedById: user.id,
            verifiedAt: new Date(),
            verificationRemarks: eff.remarks || null,
            resultingCandidateId: candidate?.id ?? null,
            version: { increment: 1 },
          },
        });
        if (updated.count === 0) throw conflict(STALE);
        await tx.importVerificationHistory.create({
          data: {
            importRecordId: rowId,
            decision:
              eff.decision === 'APPROVE'
                ? 'APPROVED'
                : eff.decision === 'LINK'
                  ? 'DUPLICATE_LINKED'
                  : 'REJECTED',
            previousStatus: 'PENDING',
            newStatus: status,
            actorId: user.id,
            remarks: eff.remarks || null,
            bulkOperationId,
            changes: candidate
              ? {
                  candidateId: candidate.id,
                  candidateNo: candidate.candidateNo,
                  copied: eff.copyEmpty,
                }
              : Prisma.JsonNull,
          },
        });
        await tx.auditLog.create({
          data: auditData(req, {
            action: 'import.row_verified',
            entityType: 'import_record',
            entityId: rowId,
            changes: { status, candidateId: candidate?.id ?? null, bulk: bulkOperationId !== null },
          }),
        });
        return { status, candidateNo: candidate?.candidateNo ?? null };
      },
      { timeout: 30_000, maxWait: 20_000 },
    );
  }

  async function createCandidate(
    tx: Prisma.TransactionClient,
    m: StoredMapped,
    r: { id: string; emailNormalized: string | null; phoneNormalized: string | null },
    user: CurrentUser,
    timeZone: string,
  ) {
    const sourceId =
      m.sourceId ??
      (
        await tx.candidateSource.findUniqueOrThrow({
          where: { code: OLD_DATA },
          select: { id: true },
        })
      ).id;
    return tx.candidate.create({
      data: {
        candidateNo: await nextNumber(tx, 'CAN', companyYear(new Date(), timeZone)),
        fullName: m.fullName!,
        email: m.email,
        emailNormalized: r.emailNormalized,
        phone: m.phone,
        phoneNormalized: r.phoneNormalized,
        currentLocation: m.currentLocation,
        domainId: m.domainId,
        totalExperienceYears: m.experienceYears,
        experienceBandId: m.experienceBandId,
        currentCompany: m.currentCompany,
        currentDesignation: m.currentDesignation,
        qualification: m.qualification,
        currentSalary: m.currentSalary,
        expectedSalary: m.expectedSalary,
        salaryPeriod: m.salaryPeriod,
        noticePeriodDays: m.noticePeriodDays,
        reasonForJobChange: m.reasonForJobChange,
        linkedinUrl: m.linkedinUrl,
        sourceId,
        receivedDate: m.receivedDate ? day(m.receivedDate) : null,
        origin: 'IMPORT',
        createdById: user.id,
      },
      select: { id: true, candidateNo: true },
    });
  }

  /** The old application and what the file says happened in it. */
  async function createHistory(
    tx: Prisma.TransactionClient,
    candidateId: string,
    m: StoredMapped,
    importRecordId: string,
    user: CurrentUser,
  ) {
    // An approved requisition with exactly this number is linked, as history only.
    const requisition = m.requestId
      ? await tx.requisition.findFirst({
          where: {
            requestNo: { equals: m.requestId, mode: 'insensitive' },
            managerStatus: 'APPROVED',
            hrStatus: 'APPROVED',
            applications: { none: { candidateId } },
          },
          select: { id: true },
        })
      : null;
    const sourceId =
      m.sourceId ??
      (
        await tx.candidateSource.findUniqueOrThrow({
          where: { code: OLD_DATA },
          select: { id: true },
        })
      ).id;
    const application = await tx.candidateRequisition.create({
      data: {
        candidateId,
        requisitionId: requisition?.id ?? null,
        isLegacy: true,
        legacyJobRole: m.jobRole,
        legacyRequestRef: m.requestId,
        legacyRecruiterName: m.recruiterName,
        sourceId,
        importRecordId,
        finalDecision: m.finalDecision,
        createdById: user.id,
      },
    });
    if (m.screeningStatus || m.screeningRemarks) {
      await tx.screening.create({
        data: {
          applicationId: application.id,
          status: m.screeningStatus ?? 'PENDING',
          remarks: m.screeningRemarks,
        },
      });
    }
    for (const i of m.interviews) {
      await tx.interview.create({
        data: {
          applicationId: application.id,
          roundNumber: i.round,
          scheduledAt: i.date ? oldMoment(i.date) : null,
          timeUnknown: i.date !== null,
          isLegacy: true,
          externalInterviewerName: i.interviewer,
          status: 'COMPLETED',
          result: i.result ?? 'PENDING_FEEDBACK',
          remarks: i.remarks,
          createdById: user.id,
        },
      });
    }
    if (m.lastContacted) {
      await tx.followUp.create({
        data: {
          applicationId: application.id,
          contactedAt: oldMoment(m.lastContacted),
          timeUnknown: true,
          contactedByName: m.contactedBy,
        },
      });
    }
    if (m.finalDecision === 'JOINED') {
      await tx.candidateJoining.create({
        data: {
          applicationId: application.id,
          status: 'JOINED',
          joiningDate: m.joiningDate ? day(m.joiningDate) : null,
          dateUnknown: !m.joiningDate,
          recordedById: user.id,
        },
      });
    }
    if (m.finalDecision === 'NOT_JOINED') {
      const reason = await tx.nonJoiningReason.findUniqueOrThrow({
        where: { code: OLD_DATA },
        select: { id: true },
      });
      await tx.candidateJoining.create({
        data: {
          applicationId: application.id,
          status: 'NOT_JOINED',
          nonJoiningReasonId: reason.id,
          remarks: 'Not recorded in the imported file',
          recordedById: user.id,
        },
      });
    }
  }

  /** LINK: fill only what the existing candidate does not have. Recorded. */
  async function fillEmpty(
    tx: Prisma.TransactionClient,
    req: Request,
    c: Prisma.CandidateGetPayload<object>,
    m: StoredMapped,
    contact: { emailNormalized: string | null; phoneNormalized: string | null },
    fields: CopyableField[],
  ) {
    const data: Prisma.CandidateUncheckedUpdateInput = {};
    const copied: string[] = [];
    const take = (field: CopyableField, empty: boolean, value: unknown, set: () => void) => {
      if (fields.includes(field) && empty && value !== null && value !== undefined) {
        set();
        copied.push(field);
      }
    };
    take('email', c.email === null, m.email, () => {
      data.email = m.email;
      data.emailNormalized = contact.emailNormalized;
    });
    take('phone', c.phone === null, m.phone, () => {
      data.phone = m.phone;
      data.phoneNormalized = contact.phoneNormalized;
    });
    take(
      'currentLocation',
      c.currentLocation === null,
      m.currentLocation,
      () => (data.currentLocation = m.currentLocation),
    );
    take('domainId', c.domainId === null, m.domainId, () => (data.domainId = m.domainId));
    take(
      'experienceBandId',
      c.experienceBandId === null,
      m.experienceBandId,
      () => (data.experienceBandId = m.experienceBandId),
    );
    take(
      'totalExperienceYears',
      c.totalExperienceYears === null,
      m.experienceYears,
      () => (data.totalExperienceYears = m.experienceYears),
    );
    take(
      'currentCompany',
      c.currentCompany === null,
      m.currentCompany,
      () => (data.currentCompany = m.currentCompany),
    );
    take(
      'currentDesignation',
      c.currentDesignation === null,
      m.currentDesignation,
      () => (data.currentDesignation = m.currentDesignation),
    );
    take(
      'qualification',
      c.qualification === null,
      m.qualification,
      () => (data.qualification = m.qualification),
    );
    // Both amounts go together with their period, so month and year are never mixed.
    take('salary', c.currentSalary === null && c.expectedSalary === null, m.salaryPeriod, () => {
      data.currentSalary = m.currentSalary;
      data.expectedSalary = m.expectedSalary;
      data.salaryPeriod = m.salaryPeriod;
    });
    take(
      'noticePeriodDays',
      c.noticePeriodDays === null,
      m.noticePeriodDays,
      () => (data.noticePeriodDays = m.noticePeriodDays),
    );
    take(
      'reasonForJobChange',
      c.reasonForJobChange === null,
      m.reasonForJobChange,
      () => (data.reasonForJobChange = m.reasonForJobChange),
    );
    take(
      'linkedinUrl',
      c.linkedinUrl === null,
      m.linkedinUrl,
      () => (data.linkedinUrl = m.linkedinUrl),
    );
    if (copied.length === 0) return;
    await tx.candidate.update({
      where: { id: c.id },
      data: { ...data, version: { increment: 1 } },
    });
    await tx.auditLog.create({
      data: auditData(req, {
        action: 'candidate.filled_from_import',
        entityType: 'candidate',
        entityId: c.id,
        changes: { fields: copied },
      }),
    });
  }

  // -------------------------------------------------------------------------
  async function decide(req: Request, user: CurrentUser, rowId: string, body: unknown) {
    const input = verifyDecisionSchema.parse(body);
    return decideOne(req, user, rowId, input, null);
  }

  async function bulk(req: Request, user: CurrentUser, body: unknown): Promise<BulkResult[]> {
    const input = verifyBulkSchema.parse(body);
    const operation = randomUUID();
    const results: BulkResult[] = [];
    // In file order, so the first row of a "same person" group comes before its repeats.
    const where = await prisma.importRecord.findMany({
      where: { id: { in: input.rows.map((r) => r.id) } },
      select: { id: true, batchId: true, rowNumber: true },
    });
    const place = new Map(
      where.map((w) => [w.id, `${w.batchId}:${String(w.rowNumber).padStart(9, '0')}`]),
    );
    const ordered = [...input.rows].sort((a, b) =>
      (place.get(a.id) ?? '').localeCompare(place.get(b.id) ?? ''),
    );
    // One by one: a row that cannot be decided does not stop the others.
    for (const row of ordered) {
      try {
        const done = await decideOne(
          req,
          user,
          row.id,
          {
            decision: input.decision,
            version: row.version,
            confirmNewPerson: false,
            copyEmpty: [],
            remarks: input.remarks,
          },
          operation,
        );
        results.push({ id: row.id, ok: true, ...done });
      } catch (err) {
        if (!(err instanceof AppError)) throw err;
        results.push({ id: row.id, ok: false, message: err.message });
      }
    }
    return results;
  }

  return { list, batchOfRow, decide, bulk };
}

export const parseVerificationQuery = (query: unknown) => verificationQuerySchema.parse(query);
export type Verification = ReturnType<typeof createVerification>;
