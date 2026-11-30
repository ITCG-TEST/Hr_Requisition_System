/**
 * Verifying imported rows (Module 2, D4). Creating candidates needs the import, candidate
 * and salary rights together.
 *
 *   GET  /verification            rows waiting (or decided), across confirmed imports
 *   GET  /verification/:rowId     one row with its possible duplicates
 *   POST /verification/:rowId     approve (new candidate), link (existing) or reject
 *   POST /verification/bulk       approve or reject several; each row on its own
 *
 * Corrections while a row waits: PATCH /imports/:id/rows/:rowId (D3).
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import { currentUser, requirePermission } from '../auth/require-permission';
import type { ImportReview } from '../imports/import-review';
import { parseVerificationQuery, type Verification } from '../imports/verification';
import { notFound } from '../lib/errors';

function rowId(req: Request) {
  const parsed = z.uuid().safeParse(req.params['rowId']);
  if (!parsed.success) throw notFound('Row not found');
  return parsed.data;
}

export function verificationRouter(verification: Verification, review: ImportReview): Router {
  const router = Router();
  router.use(
    requirePermission('import.manage'),
    requirePermission('candidate.manage'),
    requirePermission('candidate.view_confidential'),
  );

  router.get('/', async (req, res) => {
    res.json({ data: await verification.list(parseVerificationQuery(req.query)) });
  });
  router.post('/bulk', async (req, res) => {
    res.json({ data: await verification.bulk(req, currentUser(req), req.body) });
  });
  router.get('/:rowId', async (req, res) => {
    const id = rowId(req);
    res.json({ data: await review.row(currentUser(req), await verification.batchOfRow(id), id) });
  });
  router.post('/:rowId', async (req, res) => {
    res.json({ data: await verification.decide(req, currentUser(req), rowId(req), req.body) });
  });
  return router;
}
