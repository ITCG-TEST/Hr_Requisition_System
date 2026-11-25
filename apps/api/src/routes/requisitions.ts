/**
 * Requisition endpoints. Every one needs a signed-in user.
 *
 *   GET  /requisitions/form-options              lists + prefilled requester data   requisition.create
 *   POST /requisitions                           raise and submit                    requisition.create
 *   GET  /requisitions/mine                      my requisitions (filter, pages)     requisition.view_own
 *   GET  /requisitions/mine/summary              counts for the dashboard tiles      requisition.view_own
 *   GET  /requisitions/manager-queue             waiting for me / decided by me      requisition.manager_queue
 *   GET  /requisitions/hr-queue                  waiting / question sent / decided   requisition.hr_queue
 *   GET  /requisitions/:id                       one requisition with its activity   requester / its manager / HR
 *   PUT  /requisitions/:id                       edit + resubmit after changes       the requester
 *   POST /requisitions/:id/cancel                cancel until the manager decides    the requester
 *   POST /requisitions/:id/manager-decision      approve / reject / ask for changes  the assigned manager
 *   POST /requisitions/:id/hr-decision           approve / reject / ask a question   requisition.approve_hr
 *   GET  /requisitions/recruitment               HR's recruitment list               recruitment.manage
 *   GET  /requisitions/recruiters                who can be a recruiter              recruitment.manage
 *   POST /requisitions/:id/recruitment-action    assign, publish, hold, cancel, …    recruitment.manage / requisition.publish
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import {
  HR_QUEUE_FILTERS,
  MANAGER_QUEUE_FILTERS,
  MY_REQUISITION_FILTERS,
  RECRUITMENT_FILTERS,
} from '@hr/shared';
import { currentUser, requirePermission } from '../auth/require-permission';
import { notFound } from '../lib/errors';
import type { RecruitmentService } from '../requisitions/recruitment';
import type { RequisitionService } from '../requisitions/requisition-service';
import type { WorkflowService } from '../requisitions/workflow';

const paging = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};
const myListQuery = z.object({ filter: z.enum(MY_REQUISITION_FILTERS).default('all'), ...paging });
const queueQuery = z.object({
  filter: z.enum(MANAGER_QUEUE_FILTERS).default('pending'),
  ...paging,
});

const hrQueueQuery = z.object({ filter: z.enum(HR_QUEUE_FILTERS).default('pending'), ...paging });

const recruitmentQuery = z.object({
  filter: z.enum(RECRUITMENT_FILTERS).default('active'),
  ...paging,
});

/** A malformed id can never match a requisition: answer 404 like any unknown id. */
function requisitionId(req: Request) {
  const id = z.uuid().safeParse(req.params['id']);
  if (!id.success) throw notFound('Requisition not found');
  return id.data;
}

export function requisitionsRouter(
  service: RequisitionService,
  workflow: WorkflowService,
  recruitment: RecruitmentService,
): Router {
  const router = Router();

  router.get('/form-options', requirePermission('requisition.create'), async (req, res) => {
    res.json({ data: await service.formOptions(currentUser(req)) });
  });

  router.post('/', requirePermission('requisition.create'), async (req, res) => {
    const created = await service.create(req, currentUser(req), req.body);
    res.status(201).location(`/api/v1/requisitions/${created.id}`).json({ data: created });
  });

  router.get('/mine', requirePermission('requisition.view_own'), async (req, res) => {
    const { filter, page, pageSize } = myListQuery.parse(req.query);
    res.json({ data: await service.listMine(currentUser(req), filter, page, pageSize) });
  });

  router.get('/mine/summary', requirePermission('requisition.view_own'), async (req, res) => {
    res.json({ data: await service.countsMine(currentUser(req)) });
  });

  router.get('/manager-queue', requirePermission('requisition.manager_queue'), async (req, res) => {
    const { filter, page, pageSize } = queueQuery.parse(req.query);
    res.json({ data: await workflow.managerQueue(currentUser(req), filter, page, pageSize) });
  });

  router.get('/hr-queue', requirePermission('requisition.hr_queue'), async (req, res) => {
    const { filter, page, pageSize } = hrQueueQuery.parse(req.query);
    res.json({ data: await workflow.hrQueue(filter, page, pageSize) });
  });

  router.get('/recruitment', requirePermission('recruitment.manage'), async (req, res) => {
    const { filter, page, pageSize } = recruitmentQuery.parse(req.query);
    res.json({ data: await recruitment.list(currentUser(req), filter, page, pageSize) });
  });

  router.get('/recruiters', requirePermission('recruitment.manage'), async (_req, res) => {
    res.json({ data: await recruitment.recruiters() });
  });

  router.get('/:id', async (req, res) => {
    res.json({ data: await service.getForViewer(req, currentUser(req), requisitionId(req)) });
  });

  router.put('/:id', requirePermission('requisition.create'), async (req, res) => {
    res.json({
      data: await workflow.resubmit(req, currentUser(req), requisitionId(req), req.body),
    });
  });

  router.post('/:id/cancel', requirePermission('requisition.create'), async (req, res) => {
    res.json({ data: await workflow.cancel(req, currentUser(req), requisitionId(req), req.body) });
  });

  router.post(
    '/:id/manager-decision',
    requirePermission('requisition.manager_queue'),
    async (req, res) => {
      res.json({
        data: await workflow.managerDecide(req, currentUser(req), requisitionId(req), req.body),
      });
    },
  );

  router.post('/:id/hr-decision', requirePermission('requisition.approve_hr'), async (req, res) => {
    res.json({
      data: await workflow.hrDecide(req, currentUser(req), requisitionId(req), req.body),
    });
  });

  // The permission depends on the action, so the service checks it.
  router.post('/:id/recruitment-action', async (req, res) => {
    res.json({
      data: await recruitment.act(req, currentUser(req), requisitionId(req), req.body),
    });
  });

  return router;
}
