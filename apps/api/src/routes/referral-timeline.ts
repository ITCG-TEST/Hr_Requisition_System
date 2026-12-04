/**
 * Referral timeline (Module 3, R7). Needs referral.view_timeline (HR, Admin, Super Admin).
 *
 *   GET /referrals/timeline          dates of each referral: submitted, stages, closed
 *   GET /referrals/timeline/export   Excel of the filtered list; also referral.manage (HR)
 */
import { Router } from 'express';
import { requirePermission } from '../auth/require-permission';
import type { ReferralTimelineService } from '../referrals/referral-timeline';

export function referralTimelineRouter(service: ReferralTimelineService): Router {
  const router = Router();
  router.use(requirePermission('referral.view_timeline'));
  router.get('/', async (req, res) => {
    res.json({ data: await service.list(req.query) });
  });
  router.get('/export', requirePermission('referral.manage'), async (req, res) => {
    const file = await service.exportFile(req, req.query);
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${file.fileName}"`,
      'Cache-Control': 'private, no-store',
    });
    res.send(Buffer.from(file.content));
  });
  return router;
}
