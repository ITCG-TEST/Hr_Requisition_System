/**
 * Referral endpoints, HR side (Module 3, R4). All need referral.manage.
 *
 *   GET  /referrals/manage                      list: search, filters, pages
 *   GET  /referrals/manage/requisition-options  requisitions a referral can be linked to
 *   GET  /referrals/manage/:id                  one, with possible duplicates
 *   GET  /referrals/manage/:id/resume           download (audited)
 *   POST /referrals/manage/:id/status           change status (emails the referrer)
 *   POST /referrals/manage/:id/notes            internal note
 *   POST /referrals/manage/:id/link-requisition general referrals only; null removes it
 * These also need candidate.manage (R6):
 *   GET  /referrals/manage/candidate-options    find a candidate to link
 *   POST /referrals/manage/:id/link-candidate   null removes it
 *   POST /referrals/manage/:id/process          add to recruitment
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import { candidateSearchSchema, hrReferralQuerySchema } from '@hr/shared';
import { currentUser, requirePermission } from '../auth/require-permission';
import { notFound } from '../lib/errors';
import type { HrReferralService } from '../referrals/hr-referral-service';

function id(req: Request) {
  const parsed = z.uuid().safeParse(req.params['id']);
  if (!parsed.success) throw notFound('Referral not found');
  return parsed.data;
}

export function hrReferralsRouter(service: HrReferralService): Router {
  const router = Router();
  router.use(requirePermission('referral.manage'));

  router.get('/', async (req, res) => {
    const query = hrReferralQuerySchema.parse(req.query);
    res.json({ data: await service.list(currentUser(req), query) });
  });
  router.get('/requisition-options', async (_req, res) => {
    res.json({ data: await service.requisitionOptions() });
  });
  router.get('/candidate-options', requirePermission('candidate.manage'), async (req, res) => {
    const { search } = candidateSearchSchema.parse(req.query);
    res.json({ data: await service.candidateOptions(search) });
  });
  router.get('/:id', async (req, res) => {
    res.json({ data: await service.detail(currentUser(req), id(req)) });
  });
  router.get('/:id/resume', async (req, res) => {
    const file = await service.resume(req, id(req));
    res.set({
      'Content-Type': file.mimeType,
      // Always saved, never opened inside the site; the name is plain a–z0–9 (D-006).
      'Content-Disposition': `attachment; filename="${file.fileName}"`,
      'Content-Security-Policy': "sandbox; default-src 'none'",
      'Cache-Control': 'private, no-store',
    });
    res.send(file.content);
  });
  router.post('/:id/status', async (req, res) => {
    res.json({ data: await service.changeStatus(req, currentUser(req), id(req), req.body) });
  });
  router.post('/:id/notes', async (req, res) => {
    res.json({ data: await service.addNote(req, currentUser(req), id(req), req.body) });
  });
  router.post('/:id/link-requisition', async (req, res) => {
    res.json({ data: await service.linkRequisition(req, currentUser(req), id(req), req.body) });
  });
  router.post('/:id/link-candidate', requirePermission('candidate.manage'), async (req, res) => {
    res.json({ data: await service.linkCandidate(req, currentUser(req), id(req), req.body) });
  });
  router.post('/:id/process', requirePermission('candidate.manage'), async (req, res) => {
    res.json({ data: await service.process(req, currentUser(req), id(req), req.body) });
  });
  return router;
}
