/**
 * Importing old files (Module 2, D2). All need import.manage AND
 * candidate.view_confidential, because the files contain salaries.
 *
 *   POST /imports               upload one .xlsx or .csv file
 *   GET  /imports/options       dropdown options for unknown words
 *   GET  /imports/:id           the import and its numbers
 *   GET  /imports/:id/columns   sheets, headings, samples, suggested columns
 *   PUT  /imports/:id/mapping   choose sheet, heading row, columns, words; checks every row
 *   GET  /imports/:id/rows      checked rows (all, valid, errors, review, duplicates, skipped)
 * D3:
 *   GET   /imports                    history of imports
 *   GET   /imports/:id/rows/:rowId    one row with its possible duplicates
 *   PATCH /imports/:id/rows/:rowId    correct; new / link (needs candidate.manage) / leave out
 *   POST  /imports/:id/confirm        rows go to verification; no candidate is created yet
 *   POST  /imports/:id/cancel         before confirming
 *   GET   /imports/:id/file           the uploaded file (audited)
 * D5A (tidying a large old file):
 *   POST  /imports/:id/same-person    repeats inside the file are one person each
 *   POST  /imports/:id/clear-field    empty what cannot be read in one column
 * D5B:
 *   POST  /imports/:id/rows/decide    leave out / bring back chosen rows or a whole tab
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import { IMPORT_ROW_FILTERS } from '@hr/shared';
import { currentUser, requirePermission } from '../auth/require-permission';
import type { PrismaClient } from '../db/client';
import type { ImportReview } from '../imports/import-review';
import type { ImportService } from '../imports/import-service';
import { createImportTidy } from '../imports/import-tidy';
import { notFound } from '../lib/errors';
import { receiveImport, uploadedImport } from '../storage/import-upload';

const columnsQuery = z.object({
  sheet: z.string().max(150).optional(),
  headerRow: z.coerce.number().int().min(1).max(100).optional(),
});
const rowsQuery = z.object({
  filter: z.enum(IMPORT_ROW_FILTERS).default('all'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

function id(req: Request) {
  const parsed = z.uuid().safeParse(req.params['id']);
  if (!parsed.success) throw notFound('Import not found');
  return parsed.data;
}

const historyQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

function rowId(req: Request) {
  const parsed = z.uuid().safeParse(req.params['rowId']);
  if (!parsed.success) throw notFound('Row not found');
  return parsed.data;
}

export function importsRouter(
  service: ImportService,
  review: ImportReview,
  prisma: PrismaClient,
): Router {
  const router = Router();
  router.use(requirePermission('import.manage'), requirePermission('candidate.view_confidential'));
  const tidy = createImportTidy(prisma, service);

  router.post('/', receiveImport(prisma), async (req, res) => {
    const batch = await service.upload(req, currentUser(req), uploadedImport(req));
    res.status(201).location(`/api/v1/imports/${batch.id}`).json({ data: batch });
  });
  router.get('/', async (req, res) => {
    const { page, pageSize } = historyQuery.parse(req.query);
    res.json({ data: await review.history(page, pageSize) });
  });
  router.get('/options', async (_req, res) => {
    res.json({ data: await service.options() });
  });
  router.get('/:id', async (req, res) => {
    res.json({ data: await service.get(id(req)) });
  });
  router.get('/:id/columns', async (req, res) => {
    res.json({ data: await service.columns(req, id(req), columnsQuery.parse(req.query)) });
  });
  router.put('/:id/mapping', async (req, res) => {
    res.json({ data: await service.setMapping(req, id(req), req.body) });
  });
  router.get('/:id/rows', async (req, res) => {
    const { filter, page, pageSize } = rowsQuery.parse(req.query);
    res.json({ data: await service.rows(id(req), filter, page, pageSize) });
  });
  router.get('/:id/rows/:rowId', async (req, res) => {
    res.json({ data: await review.row(currentUser(req), id(req), rowId(req)) });
  });
  router.patch('/:id/rows/:rowId', async (req, res) => {
    res.json({ data: await review.change(req, currentUser(req), id(req), rowId(req), req.body) });
  });
  router.post('/:id/rows/decide', async (req, res) => {
    res.json({ data: await tidy.decideRows(req, currentUser(req), id(req), req.body) });
  });
  router.post('/:id/same-person', async (req, res) => {
    res.json({ data: await tidy.samePerson(req, currentUser(req), id(req), req.body) });
  });
  router.post('/:id/clear-field', async (req, res) => {
    res.json({ data: await tidy.clearField(req, currentUser(req), id(req), req.body) });
  });
  router.post('/:id/confirm', async (req, res) => {
    res.json({ data: await review.confirm(req, currentUser(req), id(req), req.body) });
  });
  router.post('/:id/cancel', async (req, res) => {
    res.json({ data: await review.cancel(req, id(req), req.body) });
  });
  router.get('/:id/file', async (req, res) => {
    const file = await review.file(req, id(req));
    res.set({
      'Content-Type': file.mimeType,
      // Always saved, never opened inside the site; the name is plain a–z0–9 (D-008).
      'Content-Disposition': `attachment; filename="${file.fileName}"`,
      'Content-Security-Policy': "sandbox; default-src 'none'",
      'Cache-Control': 'private, no-store',
    });
    res.send(file.content);
  });
  return router;
}
