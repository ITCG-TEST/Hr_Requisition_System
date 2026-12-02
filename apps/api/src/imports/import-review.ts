/**
 * Importing old files, second half (Module 2, D3): look at one row and its possible
 * duplicates, correct it, decide (new candidate, existing candidate, or leave out),
 * confirm or cancel the import, and the history of imports.
 *
 * Confirming does NOT create candidates: every row stays "Pending verification" until
 * HR verifies it (D4, decision J). The original row is never changed.
 */
import type { Request } from 'express';
import {
  importCancelSchema,
  importConfirmSchema,
  importRowChangeSchema,
  type CurrentUser,
  type ImportBatch,
  type ImportCell,
  type ImportField,
  type ImportMapping,
  type ImportMatch,
  type ImportRowDetail,
  type Page,
  type SourceCell,
} from '@hr/shared';
import { auditData } from '../audit/audit-log';
import { contactWhere, matchedOn } from '../candidates/candidate-identity';
import type { PrismaClient } from '../db/client';
import { Prisma } from '../generated/prisma/client';
import { companyDate } from '../lib/company-time';
import { AppError, businessRule, conflict, forbidden, notFound } from '../lib/errors';
import { loadCompanySettings } from '../lib/settings';
import { fieldError } from '../requisitions/requisition-service';
import { checkRow } from './check-row';
import {
  duplicateSql,
  recount,
  rowInclude,
  toRow,
  type ImportService,
  type StoredMapped,
} from './import-service';

const STALE = 'This row was changed by someone else. Please reload and try again.';
const BATCH_STALE = 'This import was changed by someone else. Please reload and try again.';

/** "A" → 0, "AA" → 26. */
const columnIndex = (letters: string) =>
  [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

/**
 * The row as the file had it, with HR's corrections put in. A corrected field that no
 * column was chosen for gets a column of its own.
 */
export function correctedCells(
  source: SourceCell[],
  mapping: ImportMapping['columns'],
  corrections: Partial<Record<ImportField, string | null>>,
) {
  const cells: ImportCell[] = [];
  for (const c of source) cells[columnIndex(c.column)] = c.value;
  const columns = { ...mapping };
  let extra = 1000;
  for (const [field, value] of Object.entries(corrections) as [ImportField, string | null][]) {
    const index = Object.entries(columns).find(([, f]) => f === field)?.[0];
    const at = index === undefined ? extra++ : Number(index);
    columns[String(at)] = field;
    cells[at] = value;
  }
  return { cells: Array.from(cells, (c) => c ?? null), columns };
}

export function createImportReview(prisma: PrismaClient, imports: ImportService) {
  async function rowOf(batchId: string, rowId: string) {
    const row = await prisma.importRecord.findFirst({
      where: { id: rowId, batchId },
      include: rowInclude,
    });
    if (!row) throw notFound('Row not found');
    return row;
  }
  async function isDuplicate(rowId: string) {
    const [r] = await prisma.$queryRaw<{ dup: boolean }[]>`
      SELECT ${duplicateSql} AS dup FROM import_records r WHERE r.id = ${rowId}::uuid`;
    return r?.dup ?? false;
  }

  // -------------------------------------------------------------------------
  async function row(user: CurrentUser, batchId: string, rowId: string): Promise<ImportRowDetail> {
    await imports.load(batchId);
    const r = await rowOf(batchId, rowId);
    const contact = { emailNormalized: r.emailNormalized, phoneNormalized: r.phoneNormalized };
    const where = contactWhere(contact);
    const can = (p: string) => user.permissions.includes(p as never);
    const none = Promise.resolve([]);
    const [candidates, referrals, others] = await Promise.all([
      can('candidate.manage') && where.length
        ? prisma.candidate.findMany({
            where: { OR: where },
            take: 10,
            orderBy: { createdAt: 'desc' },
          })
        : none,
      can('referral.manage') && where.length
        ? prisma.referral.findMany({
            where: { OR: where, status: { notIn: ['REJECTED', 'WITHDRAWN'] } },
            take: 10,
            orderBy: { createdAt: 'desc' },
          })
        : none,
      where.length
        ? prisma.importRecord.findMany({
            where: {
              OR: where,
              id: { not: r.id },
              verificationStatus: { not: 'REJECTED' },
              rowAction: { not: 'SKIP' },
              batch: { status: { not: 'CANCELLED' } },
            },
            include: { batch: { select: { originalFileName: true } } },
            take: 10,
            orderBy: [{ createdAt: 'desc' }, { rowNumber: 'asc' }],
          })
        : none,
    ]);
    const mapped = (o: { mappedData: unknown }) => o.mappedData as StoredMapped;
    const matches: ImportMatch[] = [
      ...candidates.map((c) => ({
        kind: 'candidate' as const,
        id: c.id,
        reference: c.candidateNo,
        name: c.fullName,
        phone: c.phone,
        email: c.email,
        status: null,
        matchedOn: matchedOn(contact, c),
      })),
      ...referrals.map((f) => ({
        kind: 'referral' as const,
        id: f.id,
        reference: f.referralNo,
        name: f.candidateName,
        phone: f.phone,
        email: f.email,
        status: f.status,
        matchedOn: matchedOn(contact, f),
      })),
      ...others.map((o) => ({
        kind: 'import' as const,
        id: o.id,
        reference: `${o.batch.originalFileName}, row ${o.rowNumber}`,
        name: mapped(o).fullName ?? '–',
        phone: mapped(o).phone,
        email: mapped(o).email,
        status: o.verificationStatus,
        matchedOn: matchedOn(contact, o),
      })),
    ];
    return { ...toRow(r, await isDuplicate(r.id)), matches };
  }

  // -------------------------------------------------------------------------
  async function change(
    req: Request,
    user: CurrentUser,
    batchId: string,
    rowId: string,
    body: unknown,
  ): Promise<ImportRowDetail> {
    const input = importRowChangeSchema.parse(body);
    const batch = await imports.load(batchId);
    const r = await rowOf(batchId, rowId);
    if (r.version !== input.version) throw conflict(STALE);
    const stored = r.mappedData as unknown as StoredMapped;

    if (input.action === 'LINK') {
      if (!user.permissions.includes('candidate.manage')) {
        await req.audit({
          action: 'import.link_denied',
          entityType: 'import_record',
          entityId: rowId,
          outcome: 'DENIED',
        });
        throw forbidden('Linking to a candidate needs the right to manage candidates.');
      }
      const exists = await prisma.candidate.count({ where: { id: input.linkCandidateId! } });
      if (!exists) throw fieldError([{ path: 'linkCandidateId', message: 'Candidate not found' }]);
    }

    // Corrections: the row is checked again by exactly the same rules.
    const corrections = input.corrections ?? stored.corrections ?? {};
    const mapping = batch.columnMapping as unknown as ImportMapping;
    const company = await loadCompanySettings(prisma);
    const { cells, columns } = correctedCells(
      r.sourceData as unknown as SourceCell[],
      mapping.columns,
      corrections,
    );
    const checked = checkRow(cells, {
      columns,
      words: mapping.words,
      salaryPeriod: mapping.salaryPeriod,
      lists: await imports.loadLists(),
      today: companyDate(new Date(), company.timeZone),
      knownRequests: await imports.approvedRequests(),
    });
    const action = input.action ?? r.rowAction;
    const next: StoredMapped = {
      ...checked.mapped,
      ...(Object.keys(corrections).length ? { corrections } : {}),
      ...(stored.decided || input.action ? { decided: true } : {}),
      // A decision made on the row itself replaces "same person as row N".
      ...(stored.sameAs && !input.action ? { sameAs: stored.sameAs } : {}),
    };

    await prisma.$transaction(async (tx) => {
      // Changes to one import take turns, and confirming or cancelling waits for them.
      // (A shared lock deadlocked: each change also updates the import's numbers.)
      const [locked] = await tx.$queryRaw<{ status: string }[]>`
        SELECT status FROM import_batches WHERE id = ${batchId}::uuid FOR UPDATE`;
      // While a row waits for verification its values may still be corrected.
      const waiting = locked?.status === 'IMPORTED' && r.verificationStatus === 'PENDING';
      if (locked?.status !== 'VALIDATED' && !(waiting && input.action === undefined)) {
        throw conflict(
          waiting
            ? 'This import is confirmed: decide on the row in verification.'
            : 'This row can no longer change.',
        );
      }
      const updated = await tx.importRecord.updateMany({
        where: { id: rowId, version: input.version },
        data: {
          mappedData: next as unknown as Prisma.InputJsonObject,
          validationErrors: checked.issues as unknown as Prisma.InputJsonArray,
          emailNormalized: checked.emailNormalized,
          phoneNormalized: checked.phoneNormalized,
          legacyRequestRef: checked.mapped.requestId,
          rowAction: action,
          linkCandidateId: action === 'LINK' ? (input.linkCandidateId ?? r.linkCandidateId) : null,
          version: { increment: 1 },
        },
      });
      if (updated.count === 0) throw conflict(STALE);
      const changedFields = Object.keys({ ...(stored.corrections ?? {}), ...corrections }).filter(
        (f) => (stored.corrections ?? {})[f as ImportField] !== corrections[f as ImportField],
      );
      await tx.importVerificationHistory.create({
        data: {
          importRecordId: rowId,
          decision: 'EDITED',
          previousStatus: 'PENDING',
          newStatus: 'PENDING',
          actorId: user.id,
          changes: {
            ...(changedFields.length
              ? {
                  corrected: Object.fromEntries(
                    changedFields.map((f) => [
                      f,
                      {
                        from: (stored.corrections ?? {})[f as ImportField] ?? null,
                        to: corrections[f as ImportField] ?? null,
                      },
                    ]),
                  ),
                }
              : {}),
            ...(input.action ? { action: { from: r.rowAction, to: input.action } } : {}),
          },
        },
      });
      await recount(tx, batchId);
      await tx.auditLog.create({
        data: auditData(req, {
          action: 'import.row_changed',
          entityType: 'import_record',
          entityId: rowId,
          // Which fields, not their values: the history keeps those, for HR only.
          changes: { fields: changedFields, action },
        }),
      });
    });
    return row(user, batchId, rowId);
  }

  // -------------------------------------------------------------------------
  async function confirm(req: Request, user: CurrentUser, id: string, body: unknown) {
    const { version } = importConfirmSchema.parse(body);
    await prisma.$transaction(async (tx) => {
      const [batch] = await tx.$queryRaw<{ status: string; version: number }[]>`
        SELECT status, version FROM import_batches WHERE id = ${id}::uuid FOR UPDATE`;
      if (!batch) throw notFound('Import not found');
      if (batch.status === 'IMPORTED') throw conflict('This import is already confirmed.');
      if (batch.status === 'CANCELLED') throw conflict('This import was cancelled.');
      if (batch.status !== 'VALIDATED')
        throw businessRule('Choose the columns and check the rows first.');
      if (batch.version !== version) throw conflict(BATCH_STALE);
      const [n] = await tx.$queryRaw<{ rows: number; errors: number; open: number }[]>`
        SELECT count(*)::int AS rows,
               count(*) FILTER (WHERE r.validation_errors @> '[{"severity":"error"}]'::jsonb)::int AS errors,
               count(*) FILTER (WHERE r.row_action = 'CREATE' AND NOT r.mapped_data ? 'decided'
                                  AND ${duplicateSql})::int AS open
          FROM import_records r WHERE r.batch_id = ${id}::uuid AND r.row_action <> 'SKIP'`;
      const rows = n?.rows ?? 0;
      if (rows === 0) throw businessRule('Every row is left out: there is nothing to import.');
      if (n?.errors) {
        throw new AppError(
          422,
          'BUSINESS_RULE',
          `${n.errors} ${n.errors === 1 ? 'row still has' : 'rows still have'} problems. Correct them or leave them out.`,
        );
      }
      if (n?.open) {
        throw new AppError(
          422,
          'BUSINESS_RULE',
          `${n.open} ${n.open === 1 ? 'row may be a person' : 'rows may be people'} already known. Choose for each: new, link, or leave out.`,
        );
      }
      await tx.importBatch.update({
        where: { id },
        data: {
          status: 'IMPORTED',
          confirmedById: user.id,
          confirmedAt: new Date(),
          importedRows: rows,
          version: { increment: 1 },
        },
      });
      await recount(tx, id);
      await tx.auditLog.create({
        data: auditData(req, {
          action: 'import.confirmed',
          entityType: 'import_batch',
          entityId: id,
          changes: { rows },
        }),
      });
    });
    return imports.get(id);
  }

  async function cancel(req: Request, id: string, body: unknown): Promise<ImportBatch> {
    const { version, reason } = importCancelSchema.parse(body);
    await prisma.$transaction(async (tx) => {
      const [batch] = await tx.$queryRaw<{ status: string; version: number }[]>`
        SELECT status, version FROM import_batches WHERE id = ${id}::uuid FOR UPDATE`;
      if (!batch) throw notFound('Import not found');
      if (batch.status === 'IMPORTED') {
        throw conflict(
          'This import is confirmed. Its rows are rejected one by one in verification.',
        );
      }
      if (batch.status === 'CANCELLED') throw conflict('This import is already cancelled.');
      if (batch.version !== version) throw conflict(BATCH_STALE);
      // The rows and the file are kept, for the record; they no longer count as duplicates.
      await tx.importBatch.update({
        where: { id },
        data: { status: 'CANCELLED', version: { increment: 1 } },
      });
      await tx.auditLog.create({
        data: auditData(req, {
          action: 'import.cancelled',
          entityType: 'import_batch',
          entityId: id,
          changes: { reason: reason || null },
        }),
      });
    });
    return imports.get(id);
  }

  // -------------------------------------------------------------------------
  async function history(page: number, pageSize: number): Promise<Page<ImportBatch>> {
    const [batches, total] = await Promise.all([
      prisma.importBatch.findMany({
        include: {
          uploadedBy: { select: { fullName: true } },
          confirmedBy: { select: { fullName: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.importBatch.count(),
    ]);
    return {
      items: await Promise.all(batches.map((b) => imports.toBatch(b))),
      total,
      page,
      pageSize,
    };
  }

  /** The uploaded file, exactly as it was. Every download is recorded. */
  async function file(req: Request, id: string) {
    const batch = await imports.load(id);
    const { content, doc } = await imports.readStoredContent(req, batch);
    await req.audit({
      action: 'import.file_downloaded',
      entityType: 'import_batch',
      entityId: id,
      changes: { documentId: doc.id },
    });
    return { content, fileName: doc.storedFileName, mimeType: doc.mimeType };
  }

  return { row, change, confirm, cancel, history, file };
}

export type ImportReview = ReturnType<typeof createImportReview>;
