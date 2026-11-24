/**
 * Referral endpoints, employee side (Module 3, R2).
 *
 *   GET  /opportunities               open vacancies (safe fields only)   vacancy.view_published
 *   GET  /opportunities/:id           one of them                         vacancy.view_published
 *   GET  /referrals/form-options      lists and consent wording           referral.create
 *   POST /referrals                   submit: `data` (JSON) + `resume`    referral.create
 *   GET  /referrals/mine              my referrals                        referral.view_own
 *   GET  /referrals/mine/summary      counts for the tiles                referral.view_own
 *   GET  /referrals/mine/:id          one of mine                         referral.view_own
 *   POST /referrals/mine/:id/withdraw withdraw until HR shortlists        referral.view_own
 */
import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { currentUser, requirePermission } from '../auth/require-permission';
import { notFound } from '../lib/errors';
import type { ReferralService } from '../referrals/referral-service';

const paging = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

function idParam(req: Request, message: string) {
  const id = z.uuid().safeParse(req.params['id']);
  if (!id.success) throw notFound(message);
  return id.data;
}
const referralId = (req: Request) => idParam(req, 'Referral not found');

export function opportunitiesRouter(service: ReferralService): Router {
  const router = Router();
  router.use(requirePermission('vacancy.view_published'));
  router.get('/', async (req, res) => {
    res.json({ data: await service.opportunities(currentUser(req)) });
  });
  router.get('/:id', async (req, res) => {
    const id = idParam(req, 'This vacancy is not open');
    res.json({ data: await service.opportunity(currentUser(req), id) });
  });
  return router;
}

export function referralsRouter(service: ReferralService, receiveResume: RequestHandler): Router {
  const router = Router();

  router.get('/form-options', requirePermission('referral.create'), async (req, res) => {
    res.json({ data: await service.formOptions(currentUser(req)) });
  });

  // The permission is checked BEFORE the file is read.
  router.post('/', requirePermission('referral.create'), receiveResume, async (req, res) => {
    const created = await service.submit(req, currentUser(req));
    res.status(201).location(`/api/v1/referrals/mine/${created.id}`).json({ data: created });
  });

  router.get('/mine', requirePermission('referral.view_own'), async (req, res) => {
    const { page, pageSize } = paging.parse(req.query);
    res.json({ data: await service.mine(currentUser(req), page, pageSize) });
  });

  router.get('/mine/summary', requirePermission('referral.view_own'), async (req, res) => {
    res.json({ data: await service.mineSummary(currentUser(req)) });
  });

  router.get('/mine/:id', requirePermission('referral.view_own'), async (req, res) => {
    res.json({ data: await service.mineDetail(req, currentUser(req), referralId(req)) });
  });

  router.post('/mine/:id/withdraw', requirePermission('referral.view_own'), async (req, res) => {
    res.json({ data: await service.withdraw(req, currentUser(req), referralId(req), req.body) });
  });

  return router;
}
