/**
 * Admin → Audit log (A4). Needs audit.view (Admin, Super Admin). Read only.
 *
 *   GET /admin/audit           entries, newest first: dates, area or action, who, outcome
 *   GET /admin/audit/options   the areas and actions recorded so far (for the filter)
 */
import { Router } from 'express';
import type { AuditAdmin } from '../admin/audit-admin';
import { requirePermission } from '../auth/require-permission';

export function adminAuditRouter(service: AuditAdmin): Router {
  const router = Router();
  router.use(requirePermission('audit.view'));
  router.get('/', async (req, res) => {
    res.json({ data: await service.list(req.query) });
  });
  router.get('/options', async (_req, res) => {
    res.json({ data: await service.options() });
  });
  return router;
}
