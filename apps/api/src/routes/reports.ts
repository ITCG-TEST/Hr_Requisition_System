/**
 * Reports (R1, D-050). Needs report.view (HR).
 *
 *   GET /reports          totals for the period, department and old-records choice
 *   GET /reports/export   the same as an Excel file, one sheet per part; also report.export
 */
import { Router } from 'express';
import { requirePermission } from '../auth/require-permission';
import type { ReportService } from '../reports/report-service';

export function reportsRouter(service: ReportService): Router {
  const router = Router();
  router.use(requirePermission('report.view'));
  router.get('/', async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    res.json({ data: await service.summary(req.query) });
  });
  router.get('/export', requirePermission('report.export'), async (req, res) => {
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
