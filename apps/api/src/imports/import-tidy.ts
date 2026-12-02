/**
 * Tidying a large old file in one step (D5A), for an import that is being checked:
 *
 *   same person   each group of repeats inside the file (see repeats.ts) is one person:
 *                 the first row becomes the candidate, the others are marked "same as
 *                 row N" and are linked to it in verification. Rows HR already decided
 *                 on are left as they are.
 *   clear field   empties what cannot be read in one column (a correction to empty);
 *                 the original row keeps the value.
 *
 * Both are one transaction, take turns with every other change to the import, and are
 * kept in each row's history.
 */
import type { Request } from 'express';
import {
  importClearFieldSchema,
  importSamePersonSchema,
  type CurrentUser,
  type ImportMapping,
  type ImportTidyResult,
  type SourceCell,
} from '@hr/shared';
import { auditData } from '../audit/audit-log';
import type { PrismaClient } from '../db/client';
import type { Prisma } from '../generated/prisma/client';
import { companyDate } from '../lib/company-time';
import { businessRule, conflict, notFound } from '../lib/errors';
import { loadCompanySettings } from '../lib/settings';
import { checkRow } from './check-row';
import { correctedCells } from './import-review';
import { recount, type ImportService, type StoredMapped } from './import-service';
import { repeatGroups } from './repeats';

const BATCH_STALE = 'This import was changed by someone else. Please reload and try again.';

export function createImportTidy(prisma: PrismaClient, imports: ImportService) {
  /** Locks the import for the change; it must be being checked, at the version HR saw. */
  async function lockBatch(tx: Prisma.TransactionClient, id: string, version: number) {
    const [b] = await tx.$queryRaw<{ status: string; version: number }[]>`
      SELECT status, version FROM import_batches WHERE id = ${id}::uuid FOR UPDATE`;
    if (!b) throw notFound('Import not found');
    if (b.status !== 'VALIDATED') {
      throw businessRule('Only an import that is being checked can be tidied up.');
    }
    if (b.version !== version) throw conflict(BATCH_STALE);
    await tx.importBatch.update({ where: { id }, data: { version: { increment: 1 } } });
  }

  async function samePerson(
    req: Request,
    user: CurrentUser,
    id: string,
    body: unknown,
  ): Promise<ImportTidyResult> {
    const { version } = importSamePersonSchema.parse(body);
    const changed = await prisma.$transaction(
      async (tx) => {
        await lockBatch(tx, id, version);
        const groups = await repeatGroups(tx, id);
        let rows = 0;
        const mark = async (
          row: { id: string; version: number },
          sameAs: { id: string; rowNumber: number } | null,
        ) => {
          const r = await tx.importRecord.findUniqueOrThrow({ where: { id: row.id } });
          const stored = r.mappedData as unknown as StoredMapped;
          await tx.importRecord.update({
            where: { id: row.id },
            data: {
              mappedData: {
                ...stored,
                decided: true,
                ...(sameAs ? { sameAs } : {}),
              } as unknown as Prisma.InputJsonObject,
              rowAction: 'CREATE',
              linkCandidateId: null,
              version: { increment: 1 },
            },
          });
          await tx.importVerificationHistory.create({
            data: {
              importRecordId: row.id,
              decision: 'EDITED',
              previousStatus: 'PENDING',
              newStatus: 'PENDING',
              actorId: user.id,
              changes: sameAs
                ? { samePersonAs: { row: sameAs.rowNumber } }
                : { action: { from: r.rowAction, to: 'CREATE' }, firstOfRepeats: true },
            },
          });
          rows += 1;
        };
        for (const g of groups) {
          const open = g.others.filter((o) => !o.decided);
          if (open.length === 0) continue;
          if (!g.keeper.decided) await mark(g.keeper, null);
          for (const o of open) {
            await mark(o, { id: g.keeper.id, rowNumber: g.keeper.rowNumber });
          }
        }
        if (rows === 0) throw businessRule('There are no repeats left to mark in this file.');
        await recount(tx, id);
        await tx.auditLog.create({
          data: auditData(req, {
            action: 'import.same_person',
            entityType: 'import_batch',
            entityId: id,
            changes: { rows },
          }),
        });
        return rows;
      },
      { timeout: 120_000 },
    );
    return { batch: await imports.get(id), rows: changed };
  }

  async function clearField(
    req: Request,
    user: CurrentUser,
    id: string,
    body: unknown,
  ): Promise<ImportTidyResult> {
    const { version, field } = importClearFieldSchema.parse(body);
    if (field === 'fullName') {
      throw businessRule('The name cannot be emptied: correct it, or leave the row out.');
    }
    const batch = await imports.load(id);
    const mapping = batch.columnMapping as unknown as ImportMapping;
    const company = await loadCompanySettings(prisma);
    const [lists, knownRequests] = await Promise.all([
      imports.loadLists(),
      imports.approvedRequests(),
    ]);
    const today = companyDate(new Date(), company.timeZone);

    const changed = await prisma.$transaction(
      async (tx) => {
        await lockBatch(tx, id, version);
        const rows = await tx.importRecord.findMany({
          where: {
            batchId: id,
            rowAction: { not: 'SKIP' },
            validationErrors: { array_contains: [{ field, severity: 'error' }] },
          },
        });
        for (const r of rows) {
          const stored = r.mappedData as unknown as StoredMapped;
          const corrections = { ...(stored.corrections ?? {}), [field]: null };
          const { cells, columns } = correctedCells(
            r.sourceData as unknown as SourceCell[],
            mapping.columns,
            corrections,
          );
          const checked = checkRow(cells, {
            columns,
            words: mapping.words,
            salaryPeriod: mapping.salaryPeriod,
            lists,
            today,
            knownRequests,
          });
          const next: StoredMapped = {
            ...checked.mapped,
            corrections,
            ...(stored.decided ? { decided: true } : {}),
            ...(stored.sameAs ? { sameAs: stored.sameAs } : {}),
          };
          await tx.importRecord.update({
            where: { id: r.id },
            data: {
              mappedData: next as unknown as Prisma.InputJsonObject,
              validationErrors: checked.issues as unknown as Prisma.InputJsonArray,
              emailNormalized: checked.emailNormalized,
              phoneNormalized: checked.phoneNormalized,
              legacyRequestRef: checked.mapped.requestId,
              version: { increment: 1 },
            },
          });
          await tx.importVerificationHistory.create({
            data: {
              importRecordId: r.id,
              decision: 'EDITED',
              previousStatus: 'PENDING',
              newStatus: 'PENDING',
              actorId: user.id,
              changes: {
                corrected: { [field]: { from: stored.corrections?.[field] ?? null, to: null } },
                clearedUnreadable: true,
              },
            },
          });
        }
        if (rows.length === 0) {
          throw businessRule('No row has a value that cannot be read in this column.');
        }
        await recount(tx, id);
        await tx.auditLog.create({
          data: auditData(req, {
            action: 'import.field_cleared',
            entityType: 'import_batch',
            entityId: id,
            changes: { field, rows: rows.length },
          }),
        });
        return rows.length;
      },
      { timeout: 120_000 },
    );
    return { batch: await imports.get(id), rows: changed };
  }

  return { samePerson, clearField };
}
export type ImportTidy = ReturnType<typeof createImportTidy>;
