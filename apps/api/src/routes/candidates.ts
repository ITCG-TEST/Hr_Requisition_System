/**
 * Candidates (Module 2, D7). All need candidate.manage; the export also candidate.export.
 *
 *   GET /candidates          search, filters, sorting, pages
 *   GET /candidates/summary  the six tiles
 *   GET /candidates/options  sources, domains and experience bands for the filters
 *   GET /candidates/export   Excel of the filtered list (no salaries; recorded)
 *   GET /candidates/:id      one candidate with applications, history and timeline
 * C1:
 *   POST /candidates                    add a candidate by hand (and to a requisition)
 *   POST /candidates/:id/applications   add the candidate to a recruiting requisition
 */
import { Router } from 'express';
import { z } from 'zod';
import { currentUser, requirePermission } from '../auth/require-permission';
import type { ApplicationService } from '../candidates/application-service';
import type { CandidateService } from '../candidates/candidate-service';
import { notFound } from '../lib/errors';

export function candidatesRouter(
  service: CandidateService,
  applications: ApplicationService,
): Router {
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
  router.post('/', async (req, res) => {
    const created = await applications.addCandidate(req, currentUser(req), req.body);
    res.status(201).location(`/api/v1/candidates/${created.id}`).json({ data: created });
  });
  router.post('/:id/applications', async (req, res) => {
    const id = z.uuid().safeParse(req.params['id']);
    if (!id.success) throw notFound('Candidate not found');
    res
      .status(201)
      .json({ data: await applications.addApplication(req, currentUser(req), id.data, req.body) });
  });
  router.get('/:id', async (req, res) => {
    const id = z.uuid().safeParse(req.params['id']);
    if (!id.success) throw notFound('Candidate not found');
    res.json({ data: await service.detail(currentUser(req), id.data) });
  });
  return router;
}
