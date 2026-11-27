/**
 * Importing old files (Module 2, D2). All need import.manage AND
 * candidate.view_confidential, because the files contain salaries.
 *
 *   POST /imports               upload one .xlsx or .csv file
 *   GET  /imports/:id           the import and its numbers
 *   GET  /imports/:id/columns   sheets, headings, samples, suggested columns
 *   PUT  /imports/:id/mapping   choose sheet, heading row, columns, words; checks every row
 *   GET  /imports/:id/rows      checked rows (all, valid, errors, review, duplicates)
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import { IMPORT_ROW_FILTERS } from '@hr/shared';
import { currentUser, requirePermission } from '../auth/require-permission';
import type { PrismaClient } from '../db/client';
import type { ImportService } from '../imports/import-service';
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

export function importsRouter(service: ImportService, prisma: PrismaClient): Router {
  const router = Router();
  router.use(requirePermission('import.manage'), requirePermission('candidate.view_confidential'));

  router.post('/', receiveImport(prisma), async (req, res) => {
    const batch = await service.upload(req, currentUser(req), uploadedImport(req));
    res.status(201).location(`/api/v1/imports/${batch.id}`).json({ data: batch });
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
  return router;
}
