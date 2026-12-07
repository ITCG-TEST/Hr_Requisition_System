/**
 * Dropdown lists (Module 2, D1A; A2). Sources, domains and designations need
 * admin.recruitment_lists (HR, Admin, Super Admin); the company lists (departments,
 * locations, employment types, interview types, contact methods, reasons for not
 * joining) need admin.master_data (Admin, Super Admin).
 *
 *   GET   /lists/:list        all options, hidden ones too
 *   POST  /lists/:list        add
 *   PATCH /lists/:list/:id    rename, hide or show
 *   PUT   /lists/:list/order  reorder
 *
 * :list is one of LIST_KEYS (@hr/shared).
 */
import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { LIST_KEYS, listPermission } from '@hr/shared';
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

/** The right each list needs (denials audited by requirePermission). */
const allowed: RequestHandler = (req, res, next) =>
  requirePermission(listPermission(listKey(req)))(req, res, next);

export function listsRouter(service: ListService): Router {
  const router = Router();

  router.get('/:list', allowed, async (req, res) => {
    res.json({ data: await service.get(listKey(req)) });
  });
  router.post('/:list', allowed, async (req, res) => {
    res.status(201).json({ data: await service.add(req, listKey(req), req.body) });
  });
  router.put('/:list/order', allowed, async (req, res) => {
    res.json({ data: await service.reorder(req, listKey(req), req.body) });
  });
  router.patch('/:list/:id', allowed, async (req, res) => {
    res.json({ data: await service.update(req, listKey(req), itemId(req), req.body) });
  });
  return router;
}
