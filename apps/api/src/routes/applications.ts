/**
 * Recording the steps of an application (C1). All need candidate.manage (HR).
 *
 *   GET   /applications/options                         lists for the forms
 *   POST  /applications/:id/screening                   a screening result
 *   POST  /applications/:id/interviews                  schedule the next round
 *   PATCH /applications/:id/interviews/:interviewId     result, reschedule or cancel
 *   POST  /applications/:id/follow-ups                  a contact with the candidate
 *   POST  /applications/:id/decision                    the next decision
 *   POST  /applications/:id/joining                     joined (fills a position) or not
 * Each answers with the whole candidate as it is now.
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import { currentUser, requirePermission } from '../auth/require-permission';
import type { ApplicationService } from '../candidates/application-service';
import { notFound } from '../lib/errors';

const param = (req: Request, name: string, what: string) => {
  const parsed = z.uuid().safeParse(req.params[name]);
  if (!parsed.success) throw notFound(`${what} not found`);
  return parsed.data;
};
const id = (req: Request) => param(req, 'id', 'Application');

export function applicationsRouter(service: ApplicationService): Router {
  const router = Router();
  router.use(requirePermission('candidate.manage'));
  router.get('/options', async (_req, res) => {
    res.json({ data: await service.options() });
  });
  router.post('/:id/screening', async (req, res) => {
    res.json({ data: await service.screening(req, currentUser(req), id(req), req.body) });
  });
  router.post('/:id/interviews', async (req, res) => {
    res
      .status(201)
      .json({ data: await service.addInterview(req, currentUser(req), id(req), req.body) });
  });
  router.patch('/:id/interviews/:interviewId', async (req, res) => {
    const interviewId = param(req, 'interviewId', 'Interview');
    res.json({
      data: await service.updateInterview(req, currentUser(req), id(req), interviewId, req.body),
    });
  });
  router.post('/:id/follow-ups', async (req, res) => {
    res
      .status(201)
      .json({ data: await service.followUp(req, currentUser(req), id(req), req.body) });
  });
  router.post('/:id/decision', async (req, res) => {
    res.json({ data: await service.decide(req, currentUser(req), id(req), req.body) });
  });
  router.post('/:id/joining', async (req, res) => {
    res.json({ data: await service.joining(req, currentUser(req), id(req), req.body) });
  });
  return router;
}
