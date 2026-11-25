/**
 * Dropdown lists (Module 2, D1A). All need admin.recruitment_lists (HR, Admin, Super Admin).
 *
 *   GET   /lists/:list        all options, hidden ones too
 *   POST  /lists/:list        add
 *   PATCH /lists/:list/:id    rename, hide or show
 *   PUT   /lists/:list/order  reorder
 *
 * :list is sources, domains or designations.
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import { LIST_KEYS } from '@hr/shared';
import type { ListService } from '../admin/list-service';
import { requirePermission } from '../auth/require-permission';
import { notFound } from '../lib/errors';

function listKey(req: Request) {
  const parsed = z.enum(LIST_KEYS).safeParse(req.params['list']);
  if (!parsed.success) throw notFound('List not found');
  return parsed.data;
}

function itemId(req: Request) {
  const parsed = z.uuid().safeParse(req.params['id']);
  if (!parsed.success) throw notFound('Option not found');
  return parsed.data;
}

export function listsRouter(service: ListService): Router {
  const router = Router();
  router.use(requirePermission('admin.recruitment_lists'));

  router.get('/:list', async (req, res) => {
    res.json({ data: await service.get(listKey(req)) });
  });
  router.post('/:list', async (req, res) => {
    res.status(201).json({ data: await service.add(req, listKey(req), req.body) });
  });
  router.put('/:list/order', async (req, res) => {
    res.json({ data: await service.reorder(req, listKey(req), req.body) });
  });
  router.patch('/:list/:id', async (req, res) => {
    res.json({ data: await service.update(req, listKey(req), itemId(req), req.body) });
  });
  return router;
}
