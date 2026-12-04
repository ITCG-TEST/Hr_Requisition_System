/**
 * Importing old files (Module 2): upload, choose columns, check rows (D2); correct rows,
 * decide on duplicates, confirm or cancel, history (D3). Nothing becomes a candidate
 * here: rows stay in the import area until HR verifies them (D4, decision J).
 */
import { createHash, randomUUID } from 'node:crypto';
import type { Request } from 'express';
import {
  FINAL_DECISIONS,
  importMappingSchema,
  INTERVIEW_RESULTS,
  normalizeWord,
  SCREENING_STATUSES,
  WORD_FIELDS,
  type CurrentUser,
  type ImportBatch,
  type ImportCell,
  type ImportCheckResult,
  type ImportField,
  type ImportColumns,
  type ImportIssue,
  type ImportMapping,
  type ImportRow,
  type ImportRowFilter,
  type MappedRow,
  type Page,
  type SourceCell,
  type UnknownWord,
  type WordOption,
} from '@hr/shared';
import { auditData } from '../audit/audit-log';
import type { PrismaClient } from '../db/client';
import { Prisma } from '../generated/prisma/client';
import { companyDate } from '../lib/company-time';
import { AppError, conflict, notFound } from '../lib/errors';
import { loadCompanySettings, loadImportSettings } from '../lib/settings';
import { fieldError } from '../requisitions/requisition-service';
import type { FileStorage } from '../storage/storage';
import { documentFingerprint, sameDocument } from '../storage/office-files';
import { checkRow, type CheckedRow, type Lists } from './check-row';
import {
  cellText,
  columnLetter,
  isBlank,
  readImportFile,
  UnreadableFile,
  type ReadFile,
} from './read-file';
import { repeatSummary } from './repeats';
import { suggestColumns, suggestHeaderRow } from './suggest-columns';

const STALE = 'This import was changed by someone else. Please reload and try again.';
const LONG = { timeout: 120_000, maxWait: 20_000 };

const label = (value: string) =>
  (value.charAt(0) + value.slice(1).toLowerCase()).replaceAll('_', ' ');
const fixed = (values: readonly string[]): WordOption[] =>
  values.map((value) => ({ value, label: label(value) }));

/** Keeps a–z, 0–9 only (D-006, D-008). */
const storedName = (original: string) =>
  original
    .replace(/\.[^.]*$/, '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 60) || 'file';

const batchInclude = {
  uploadedBy: { select: { fullName: true } },
  confirmedBy: { select: { fullName: true } },
} as const;
export type BatchRow = Prisma.ImportBatchGetPayload<{ include: typeof batchInclude }>;

/**
 * Same phone or email as a candidate, a live referral, or another row waiting to be
 * imported. One condition per column, so that each can use its index (an OR cannot).
 */
export const sameIn = (column: 'email_normalized' | 'phone_normalized') => {
  const c = Prisma.raw(column);
  return Prisma.sql`
  EXISTS (SELECT 1 FROM candidates c WHERE c.${c} = r.${c})
  OR EXISTS (SELECT 1 FROM referrals f
              WHERE f.${c} = r.${c} AND f.status NOT IN ('REJECTED', 'WITHDRAWN'))
  OR EXISTS (SELECT 1 FROM import_records o JOIN import_batches b ON b.id = o.batch_id
              WHERE o.${c} = r.${c} AND o.id <> r.id AND b.status <> 'CANCELLED'
                AND o.verification_status <> 'REJECTED' AND o.row_action <> 'SKIP')`;
};
export const duplicateSql = Prisma.sql`(${sameIn('email_normalized')} OR ${sameIn('phone_normalized')})`;
export const hasIssue = (severity: ImportIssue['severity']) =>
  Prisma.sql`r.validation_errors @> ${JSON.stringify([{ severity }])}::jsonb`;

export function createImportService(prisma: PrismaClient, storage: FileStorage) {
  async function toBatch(b: BatchRow): Promise<ImportBatch> {
    const validated = b.status === 'VALIDATED';
    const [skippedRows, byStatus, cancel, open, repeats, errorFields, review] = await Promise.all([
      prisma.importRecord.count({ where: { batchId: b.id, rowAction: 'SKIP' } }),
      prisma.importRecord.groupBy({
        by: ['verificationStatus'],
        where: { batchId: b.id, rowAction: { not: 'SKIP' } },
        _count: true,
      }),
      b.status === 'CANCELLED'
        ? prisma.auditLog.findFirst({
            where: { entityId: b.id, action: 'import.cancelled' },
            orderBy: { occurredAt: 'desc' },
          })
        : null,
      // Possible duplicates still waiting for HR's choice: confirming needs none.
      b.status === 'VALIDATED'
        ? prisma.$queryRaw<{ n: number }[]>`
            SELECT count(*)::int AS n FROM import_records r
             WHERE r.batch_id = ${b.id}::uuid AND r.row_action = 'CREATE'
               AND NOT r.mapped_data ? 'decided' AND ${duplicateSql}`
        : [],
      validated ? repeatSummary(prisma, b.id) : { people: 0, rows: 0, open: 0 },
      validated
        ? prisma.$queryRaw<{ field: ImportField; n: number }[]>`
            SELECT e->>'field' AS field, count(DISTINCT r.id)::int AS n
              FROM import_records r, jsonb_array_elements(r.validation_errors) e
             WHERE r.batch_id = ${b.id}::uuid AND r.row_action <> 'SKIP'
               AND e->>'severity' = 'error'
             GROUP BY 1`
        : [],
      validated
        ? prisma.$queryRaw<{ n: number }[]>`
            SELECT count(*)::int AS n FROM import_records r
             WHERE r.batch_id = ${b.id}::uuid AND ${tabSql('review')}`
        : [],
    ]);
    const count = (status: string) =>
      b.status === 'IMPORTED'
        ? (byStatus.find((x) => x.verificationStatus === status)?._count ?? 0)
        : 0;
    const same = await prisma.importBatch.findMany({
      where: { fileSha256: b.fileSha256, id: { not: b.id }, status: { not: 'CANCELLED' } },
      include: batchInclude,
      orderBy: { createdAt: 'desc' },
      take: 5,
    });
    return {
      id: b.id,
      version: b.version,
      fileName: b.originalFileName,
      sizeBytes: b.fileSizeBytes,
      status: b.status,
      uploadedBy: b.uploadedBy.fullName,
      uploadedAt: b.createdAt.toISOString(),
      sheet: b.sheetName,
      headerRow: b.sheetName ? b.headerRow : null,
      totalRows: b.totalRows,
      validRows: b.validRows,
      errorRows: b.errorRows,
      duplicateRows: b.duplicateRows,
      reviewRows: review[0]?.n ?? 0,
      skippedRows,
      openDuplicates: open[0]?.n ?? 0,
      repeats,
      errorFields: Object.fromEntries(errorFields.map((e) => [e.field, e.n])),
      importedRows: b.importedRows,
      confirmedBy: b.confirmedBy?.fullName ?? null,
      confirmedAt: b.confirmedAt?.toISOString() ?? null,
      cancelReason:
        ((cancel?.changes as { reason?: string } | null | undefined)?.reason ?? null) || null,
      mapping: (b.columnMapping as ImportBatch['mapping']) ?? null,
      verification: {
        PENDING: count('PENDING'),
        APPROVED: count('APPROVED'),
        DUPLICATE_LINKED: count('DUPLICATE_LINKED'),
        REJECTED: count('REJECTED'),
      },
      sameFileAs: same.map((s) => ({
        id: s.id,
        fileName: s.originalFileName,
        uploadedBy: s.uploadedBy.fullName,
        uploadedAt: s.createdAt.toISOString(),
      })),
    };
  }

  async function load(id: string): Promise<BatchRow> {
    const batch = await prisma.importBatch.findUnique({ where: { id }, include: batchInclude });
    if (!batch) throw notFound('Import not found');
    return batch;
  }
  const get = async (id: string) => toBatch(await load(id));

  // -------------------------------------------------------------------------
  async function upload(
    req: Request,
    user: CurrentUser,
    file: { content: Buffer; originalName: string },
  ): Promise<ImportBatch> {
    let parsed: ReadFile;
    try {
      parsed = await readImportFile(file.content, file.originalName);
    } catch (err) {
      if (err instanceof UnreadableFile) {
        throw fieldError([{ path: 'file', message: err.message }]);
      }
      throw err;
    }
    const { timeZone } = await loadCompanySettings(prisma);
    const id = randomUUID();
    const sha256 = createHash('sha256').update(file.content).digest('hex');
    const folder = `Imports/${id}`;
    const stored = await storage.save({
      folder,
      baseName: `import_${companyDate(new Date(), timeZone).replaceAll('-', '')}_${storedName(file.originalName)}`,
      extension: parsed.extension,
      content: file.content,
    });
    try {
      await prisma.$transaction(async (tx) => {
        await tx.importBatch.create({
          data: {
            id,
            originalFileName: file.originalName,
            fileSizeBytes: file.content.length,
            fileSha256: sha256,
            uploadedById: user.id,
          },
        });
        await tx.document.create({
          data: {
            importBatchId: id,
            documentType: 'IMPORT_FILE',
            storageProvider: storage.provider,
            storageItemId: stored.itemId,
            storageFolder: folder,
            storedFileName: stored.fileName,
            originalFileName: file.originalName,
            mimeType: parsed.mimeType,
            sizeBytes: file.content.length,
            // The import keeps the whole-file fingerprint (same file twice?); the document
            // the content fingerprint, which SharePoint's properties do not change (D-037).
            sha256: documentFingerprint(file.content, `x.${parsed.extension}`),
            uploadedById: user.id,
          },
        });
        await tx.auditLog.create({
          data: auditData(req, {
            action: 'import.uploaded',
            entityType: 'import_batch',
            entityId: id,
            changes: { fileName: file.originalName, sizeBytes: file.content.length },
          }),
        });
      });
    } catch (err) {
      await storage.remove(stored.itemId).catch(() => undefined);
      throw err;
    }
    return get(id);
  }

  /** The stored file, only if it is still exactly what was uploaded. */
  async function readStoredContent(req: Request, batch: BatchRow) {
    const doc = await prisma.document.findFirst({
      where: { importBatchId: batch.id, documentType: 'IMPORT_FILE', deletedAt: null },
    });
    if (!doc) throw notFound('The file was not found');
    const content = await storage.read(doc.storageItemId).catch((err: unknown) => {
      req.log.error({ err, documentId: doc.id }, 'Import file could not be read');
      throw notFound('The file could not be found. Please contact IT support.');
    });
    if (!sameDocument(content, doc.storedFileName, doc.sha256)) {
      await req.audit({
        action: 'import.file_tampered',
        entityType: 'import_batch',
        entityId: batch.id,
        outcome: 'FAILED',
      });
      throw conflict('This file was changed after it was uploaded. Please upload it again.');
    }
    return { content, doc };
  }

  async function readStored(req: Request, batch: BatchRow): Promise<ReadFile> {
    const { content } = await readStoredContent(req, batch);
    try {
      return await readImportFile(content, batch.originalFileName);
    } catch (err) {
      if (err instanceof UnreadableFile) throw new AppError(422, 'BUSINESS_RULE', err.message);
      throw err;
    }
  }

  function sheetOf(file: ReadFile, name: string | undefined) {
    const sheet = name
      ? file.sheets.find((s) => s.name === name)
      : // The sheet that looks most like data.
        file.sheets.reduce((a, b) => (b.rows.length > a.rows.length ? b : a));
    if (!sheet) throw fieldError([{ path: 'sheet', message: 'This sheet is not in the file' }]);
    return sheet;
  }

  // -------------------------------------------------------------------------
  async function columns(
    req: Request,
    id: string,
    query: { sheet?: string | undefined; headerRow?: number | undefined },
  ): Promise<ImportColumns> {
    const file = await readStored(req, await load(id));
    const sheet = sheetOf(file, query.sheet);
    const texts = sheet.rows.slice(0, 100).map((row) => row.map(cellText));
    const headerRow = query.headerRow ?? suggestHeaderRow(texts);
    const headers = (texts[headerRow - 1] ?? []).map((h) => h.trim());
    const body = sheet.rows.slice(headerRow);
    const width = Math.max(headers.length, ...body.slice(0, 200).map((r) => r.length), 0);
    const suggested = suggestColumns(Array.from({ length: width }, (_, i) => headers[i] ?? ''));
    const from = Math.max(0, headerRow - 3);
    return {
      sheets: file.sheets.map((s) => ({ name: s.name, rows: s.rows.length })),
      sheet: sheet.name,
      headerRow,
      columns: Array.from({ length: width }, (_, index) => ({
        index,
        letter: columnLetter(index),
        header: headers[index] ?? '',
        samples: body
          .map((row) => cellText(row[index]).trim())
          .filter(Boolean)
          .slice(0, 3)
          .map((s) => s.slice(0, 80)),
        suggested: suggested[index] ?? null,
      })),
      firstRows: texts.slice(from, headerRow + 5).map((row, i) => ({
        row: from + i + 1,
        cells: row.map((c) => c.slice(0, 80)),
      })),
    };
  }

  async function loadLists(): Promise<Lists> {
    const where = { isActive: true };
    const orderBy = [{ sortOrder: 'asc' as const }, { name: 'asc' as const }];
    const select = { id: true, name: true } as const;
    const [sources, domains, bands] = await Promise.all([
      prisma.candidateSource.findMany({ where, orderBy, select }),
      prisma.domain.findMany({ where, orderBy, select }),
      prisma.experienceBand.findMany({ where, orderBy }),
    ]);
    const option = (r: { id: string; name: string }) => ({ value: r.id, label: r.name });
    return {
      options: {
        source: sources.map(option),
        domain: domains.map(option),
        experienceBand: bands.map(option),
        screening: fixed(SCREENING_STATUSES),
        interviewResult: fixed(INTERVIEW_RESULTS),
        finalDecision: fixed(FINAL_DECISIONS),
      },
      bands: bands.map((b) => ({
        id: b.id,
        min: b.minYears.toNumber(),
        max: b.maxYears?.toNumber() ?? null,
      })),
    };
  }

  /** What HR chose for a word in earlier files (newest first). */
  async function remembered(exceptId: string) {
    const earlier = await prisma.importBatch.findMany({
      where: { id: { not: exceptId }, status: { in: ['VALIDATED', 'IMPORTED'] } },
      select: { columnMapping: true },
      orderBy: { updatedAt: 'desc' },
      take: 20,
    });
    const found = new Map<string, string | null>();
    for (const { columnMapping } of earlier) {
      const words = (columnMapping as { words?: ImportMapping['words'] } | null)?.words ?? {};
      for (const field of WORD_FIELDS) {
        for (const [word, value] of Object.entries(words[field] ?? {})) {
          const key = `${field}:${normalizeWord(word)}`;
          if (!found.has(key)) found.set(key, value);
        }
      }
    }
    return found;
  }

  async function approvedRequests() {
    const rows = await prisma.requisition.findMany({
      where: { managerStatus: 'APPROVED', hrStatus: 'APPROVED' },
      select: { requestNo: true },
    });
    return new Set(rows.map((r) => r.requestNo.toUpperCase()));
  }

  // -------------------------------------------------------------------------
  async function setMapping(req: Request, id: string, body: unknown): Promise<ImportCheckResult> {
    const input = importMappingSchema.parse(body);
    const batch = await load(id);
    if (batch.status === 'IMPORTED' || batch.status === 'CANCELLED') {
      throw conflict('This import is finished and can no longer be changed.');
    }
    if (batch.version !== input.version) throw conflict(STALE);
    if (!input.discardRowChanges) {
      const [changed] = await prisma.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM import_records r
         WHERE r.batch_id = ${id}::uuid
           AND (r.row_action <> 'CREATE' OR r.mapped_data ? 'corrections' OR r.mapped_data ? 'decided')`;
      if (changed?.n) {
        throw new AppError(
          409,
          'CONFLICT',
          `${changed.n} ${changed.n === 1 ? 'row was' : 'rows were'} corrected or decided on. Checking again throws that away.`,
        );
      }
    }

    const [file, lists, settings, company] = await Promise.all([
      readStored(req, batch),
      loadLists(),
      loadImportSettings(prisma),
      loadCompanySettings(prisma),
    ]);
    const sheet = sheetOf(file, input.sheet);
    const headers = (sheet.rows[input.headerRow - 1] ?? []).map((c) => cellText(c).trim());
    const rows = sheet.rows
      .map((cells, i) => ({ rowNumber: i + 1, cells }))
      .slice(input.headerRow)
      .filter(({ cells }) => cells.some((c) => !isBlank(c)));
    if (rows.length === 0) {
      throw fieldError([{ path: 'headerRow', message: 'There are no rows below the headings' }]);
    }
    if (rows.length > settings.maxRows) {
      throw fieldError([
        {
          path: 'sheet',
          message: `${rows.length} rows; at most ${settings.maxRows} in one file. Please split the file`,
        },
      ]);
    }

    const knownRequests = await approvedRequests();
    const today = companyDate(new Date(), company.timeZone);
    const checked: (CheckedRow & { rowNumber: number; cells: ImportCell[] })[] = [];
    for (const { rowNumber, cells } of rows) {
      checked.push({
        rowNumber,
        cells,
        ...checkRow(cells, { ...input, lists, today, knownRequests }),
      });
      // Let other people's requests in between.
      if (checked.length % 200 === 0) await new Promise((go) => setImmediate(go));
    }
    const isError = (issues: ImportIssue[]) => issues.some((i) => i.severity === 'error');
    const errorRows = checked.filter((r) => isError(r.issues)).length;
    const earlier = await remembered(id);
    const unknown = new Map<string, UnknownWord>();
    for (const row of checked) {
      for (const { field, word } of row.unknown) {
        const key = `${field}:${normalizeWord(word)}`;
        const known = unknown.get(key);
        if (known) known.rows += 1;
        else {
          const value = earlier.get(key);
          const usable = value === null || lists.options[field].some((o) => o.value === value);
          unknown.set(key, {
            field,
            word,
            rows: 1,
            ...(earlier.has(key) && usable ? { remembered: value ?? null } : {}),
          });
        }
      }
    }
    const unknownWords = [...unknown.values()].sort((a, b) => b.rows - a.rows);
    // Kept with the import, so the screen can show them again later.
    const mapping = {
      sheet: sheet.name,
      headerRow: input.headerRow,
      columns: input.columns,
      salaryPeriod: input.salaryPeriod,
      words: input.words,
      unknownWords,
    };

    await prisma.$transaction(async (tx) => {
      const updated = await tx.importBatch.updateMany({
        where: { id, version: input.version, status: { in: ['UPLOADED', 'MAPPED', 'VALIDATED'] } },
        data: {
          status: 'VALIDATED',
          sheetName: sheet.name,
          headerRow: input.headerRow,
          columnMapping: mapping as unknown as Prisma.InputJsonObject,
          totalRows: checked.length,
          validRows: checked.length - errorRows,
          errorRows,
          version: { increment: 1 },
        },
      });
      if (updated.count === 0) throw conflict(STALE);
      // Nothing was confirmed yet: checking again replaces the earlier check. A row with a
      // history of corrections keeps its history (which can never be deleted): it is
      // updated in place, and the history records that it was checked again.
      const withHistory = await tx.importRecord.findMany({
        where: { batchId: id, verificationHistory: { some: {} } },
        select: { id: true, rowNumber: true, mappedData: true },
      });
      await tx.importRecord.deleteMany({
        where: { batchId: id, id: { notIn: withHistory.map((r) => r.id) } },
      });
      const data = (r: (typeof checked)[number]) => ({
        sourceData: sourceCells(r.cells, headers) as unknown as Prisma.InputJsonArray,
        mappedData: r.mapped as unknown as Prisma.InputJsonObject,
        validationErrors: r.issues as unknown as Prisma.InputJsonArray,
        legacyRequestRef: r.mapped.requestId,
        emailNormalized: r.emailNormalized,
        phoneNormalized: r.phoneNormalized,
      });
      for (const kept of withHistory) {
        const again = checked.find((r) => r.rowNumber === kept.rowNumber);
        await tx.importRecord.update({
          where: { id: kept.id },
          data: again
            ? {
                ...data(again),
                rowAction: 'CREATE',
                linkCandidateId: null,
                version: { increment: 1 },
              }
            : {
                // Not below the headings any more: left out, but kept for the record.
                rowAction: 'SKIP',
                linkCandidateId: null,
                mappedData: {
                  ...(kept.mappedData as Prisma.JsonObject),
                  corrections: undefined,
                  decided: true,
                } as Prisma.InputJsonObject,
                validationErrors: [
                  {
                    field: 'fullName',
                    severity: 'review',
                    message: 'Not part of the rows any more after checking again',
                  },
                ] as Prisma.InputJsonArray,
                version: { increment: 1 },
              },
        });
        await tx.importVerificationHistory.create({
          data: {
            importRecordId: kept.id,
            decision: 'EDITED',
            previousStatus: 'PENDING',
            newStatus: 'PENDING',
            actorId: req.user!.id,
            changes: { checkedAgain: true, correctionsDiscarded: true },
          },
        });
      }
      const fresh = checked.filter((r) => !withHistory.some((k) => k.rowNumber === r.rowNumber));
      for (let i = 0; i < fresh.length; i += 500) {
        await tx.importRecord.createMany({
          data: fresh
            .slice(i, i + 500)
            .map((r) => ({ batchId: id, rowNumber: r.rowNumber, ...data(r) })),
        });
      }
      // Thousands of new rows: without fresh statistics the database plans badly.
      await tx.$executeRaw`ANALYZE import_records`;
      await recount(tx, id);
      await tx.auditLog.create({
        data: auditData(req, {
          action: 'import.checked',
          entityType: 'import_batch',
          entityId: id,
          changes: { sheet: sheet.name, rows: checked.length, errorRows },
        }),
      });
    }, LONG);

    return {
      batch: await get(id),
      reviewRows: checked.filter(
        (r) => !isError(r.issues) && r.issues.some((i) => i.severity === 'review'),
      ).length,
      unknownWords,
      options: lists.options,
    };
  }

  // -------------------------------------------------------------------------
  async function rows(
    id: string,
    filter: ImportRowFilter,
    page: number,
    pageSize: number,
  ): Promise<Page<ImportRow>> {
    await load(id);
    const where = Prisma.sql`r.batch_id = ${id}::uuid AND ${tabSql(filter)}`;
    // The page first; then only its rows are compared.
    const [found, [count]] = await Promise.all([
      prisma.$queryRaw<{ id: string; dup: boolean }[]>`
        WITH page AS MATERIALIZED (
          SELECT r.id FROM import_records r
           WHERE ${where} ORDER BY r.row_number LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize})
        SELECT r.id, ${duplicateSql} AS dup FROM import_records r JOIN page ON page.id = r.id`,
      prisma.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM import_records r WHERE ${where}`,
    ]);
    const records = await prisma.importRecord.findMany({
      where: { id: { in: found.map((f) => f.id) } },
      include: rowInclude,
      orderBy: { rowNumber: 'asc' },
    });
    return {
      items: records.map((r) => toRow(r, found.find((f) => f.id === r.id)?.dup ?? false)),
      total: count?.n ?? 0,
      page,
      pageSize,
    };
  }

  /** The dropdown options for unknown words. */
  const options = async () => (await loadLists()).options;

  return {
    options,
    upload,
    get,
    load,
    toBatch,
    columns,
    setMapping,
    rows,
    loadLists,
    approvedRequests,
    readStoredContent,
  };
}

/** Rows HR has not left out. */
const kept = Prisma.sql`r.row_action <> 'SKIP'`;

/** Which rows each tab of the rows list shows (also used to change a whole tab, D5B). */
export const tabSql = (filter: ImportRowFilter) =>
  ({
    all: Prisma.sql`TRUE`,
    errors: Prisma.sql`${kept} AND ${hasIssue('error')}`,
    valid: Prisma.sql`${kept} AND NOT (${hasIssue('error')})`,
    review: Prisma.sql`${kept} AND NOT (${hasIssue('error')}) AND ${hasIssue('review')}`,
    duplicates: Prisma.sql`${kept} AND ${duplicateSql}`,
    skipped: Prisma.sql`NOT ${kept}`,
  })[filter];

/** The numbers on the import, after any change to its rows. */
export async function recount(tx: Prisma.TransactionClient, id: string) {
  const [n] = await tx.$queryRaw<{ valid: number; errors: number; duplicates: number }[]>`
    SELECT count(*) FILTER (WHERE ${kept} AND NOT (${hasIssue('error')}))::int AS valid,
           count(*) FILTER (WHERE ${kept} AND ${hasIssue('error')})::int AS errors,
           count(*) FILTER (WHERE ${kept} AND ${duplicateSql})::int AS duplicates
      FROM import_records r WHERE r.batch_id = ${id}::uuid`;
  await tx.importBatch.update({
    where: { id },
    data: {
      validRows: n?.valid ?? 0,
      errorRows: n?.errors ?? 0,
      duplicateRows: n?.duplicates ?? 0,
    },
  });
}

export const rowInclude = {
  linkCandidate: { select: { id: true, candidateNo: true, fullName: true } },
  resultingCandidate: { select: { id: true, candidateNo: true, fullName: true } },
  verifiedBy: { select: { fullName: true } },
} satisfies Prisma.ImportRecordInclude;
type RowWithLink = Prisma.ImportRecordGetPayload<{ include: typeof rowInclude }>;

/** What is kept in mapped_data besides the row itself. */
export type StoredMapped = MappedRow & {
  corrections?: Partial<Record<ImportField, string | null>>;
  decided?: boolean;
  /** HR said: the same person as this earlier row of the file (D5A). */
  sameAs?: { id: string; rowNumber: number };
};

export function toRow(r: RowWithLink, possibleDuplicate: boolean): ImportRow {
  const {
    corrections = {},
    decided = false,
    sameAs = null,
    ...mapped
  } = r.mappedData as unknown as StoredMapped;
  return {
    id: r.id,
    rowNumber: r.rowNumber,
    version: r.version,
    source: r.sourceData as unknown as SourceCell[],
    mapped,
    issues: r.validationErrors as unknown as ImportIssue[],
    possibleDuplicate,
    action: r.rowAction,
    linkCandidate: r.linkCandidate,
    corrections,
    decided,
    sameAs,
    verification: {
      status: r.verificationStatus,
      by: r.verifiedBy?.fullName ?? null,
      at: r.verifiedAt?.toISOString() ?? null,
      remarks: r.verificationRemarks,
      candidate: r.resultingCandidate,
    },
  };
}

/** The original row by column position: headings repeat, so a name is never the key. */
function sourceCells(cells: ImportCell[], headers: string[]): SourceCell[] {
  return cells.flatMap((value, i) =>
    value === null ? [] : [{ column: columnLetter(i), header: headers[i] ?? '', value }],
  );
}

export type ImportService = ReturnType<typeof createImportService>;
