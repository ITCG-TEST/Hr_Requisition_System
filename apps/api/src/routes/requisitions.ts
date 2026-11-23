/**
 * Requisition endpoints (Level 6). Every one needs a signed-in user.
 *
 *   GET  /api/v1/requisitions/form-options   lists + prefilled requester data   requisition.create
 *   POST /api/v1/requisitions                raise and submit                    requisition.create
 *   GET  /api/v1/requisitions/mine           my requisitions (filter, pages)     requisition.view_own
 *   GET  /api/v1/requisitions/mine/summary   counts for the dashboard tiles      requisition.view_own
 *   GET  /api/v1/requisitions/:id            one requisition with its activity   requester / its manager / HR
 */
import { Router } from 'express';
import { z } from 'zod';
import { MY_REQUISITION_FILTERS } from '@hr/shared';
import { currentUser, requirePermission } from '../auth/require-permission';
import { notFound } from '../lib/errors';
import type { RequisitionService } from '../requisitions/requisition-service';

const listQuery = z.object({
  filter: z.enum(MY_REQUISITION_FILTERS).default('all'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const uuid = z.uuid();

export function requisitionsRouter(service: RequisitionService): Router {
  const router = Router();

  router.get('/form-options', requirePermission('requisition.create'), async (req, res) => {
    res.json({ data: await service.formOptions(currentUser(req)) });
  });

  router.post('/', requirePermission('requisition.create'), async (req, res) => {
    const created = await service.create(req, currentUser(req), req.body);
    res.status(201).location(`/api/v1/requisitions/${created.id}`).json({ data: created });
  });

  router.get('/mine', requirePermission('requisition.view_own'), async (req, res) => {
    const { filter, page, pageSize } = listQuery.parse(req.query);
    res.json({ data: await service.listMine(currentUser(req), filter, page, pageSize) });
  });

  router.get('/mine/summary', requirePermission('requisition.view_own'), async (req, res) => {
    res.json({ data: await service.countsMine(currentUser(req)) });
  });

  router.get('/:id', async (req, res) => {
    const id = uuid.safeParse(req.params['id']);
    if (!id.success) throw notFound('Requisition not found');
    res.json({ data: await service.getForViewer(req, currentUser(req), id.data) });
  });

  return router;
}
