/**
 * Candidates (Module 2, D7). All need candidate.manage; the export also candidate.export.
 *
 *   GET /candidates          search, filters, sorting, pages
 *   GET /candidates/summary  the six tiles
 *   GET /candidates/options  sources, domains and experience bands for the filters
 *   GET /candidates/export   Excel of the filtered list (no salaries; recorded)
 *   GET /candidates/:id      one candidate with applications, history and timeline
 */
import { Router } from 'express';
import { z } from 'zod';
import { currentUser, requirePermission } from '../auth/require-permission';
import type { CandidateService } from '../candidates/candidate-service';
import { notFound } from '../lib/errors';

export function candidatesRouter(service: CandidateService): Router {
  const router = Router();
  router.use(requirePermission('candidate.manage'));

  router.get('/', async (req, res) => {
    res.json({ data: await service.list(req.query) });
  });
  router.get('/options', async (_req, res) => {
    res.json({ data: await service.filterOptions() });
  });
  router.get('/summary', async (_req, res) => {
    res.json({ data: await service.summary() });
  });
  router.get('/export', requirePermission('candidate.export'), async (req, res) => {
    const file = await service.exportFile(req, req.query);
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${file.fileName}"`,
      'Cache-Control': 'private, no-store',
    });
    res.send(Buffer.from(file.content));
  });
  router.get('/:id', async (req, res) => {
    const id = z.uuid().safeParse(req.params['id']);
    if (!id.success) throw notFound('Candidate not found');
    res.json({ data: await service.detail(currentUser(req), id.data) });
  });
  return router;
}
