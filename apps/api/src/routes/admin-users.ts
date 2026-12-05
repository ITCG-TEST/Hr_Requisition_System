/**
 * Admin → Users (A1). All need admin.users (Admin, Super Admin); Admin and Super Admin
 * roles are changed only with admin.manage_admins (checked in user-admin.ts).
 *
 *   GET   /admin/users           search, role, department, active / inactive, pages
 *   GET   /admin/users/options   roles, departments, designations, locations, managers
 *   GET   /admin/users/:id       one user with manager history
 *   POST  /admin/users           add a user (they can then sign in with Microsoft)
 *   PATCH /admin/users/:id       details, manager, roles, active
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import type { UserAdmin } from '../admin/user-admin';
import { currentUser, requirePermission } from '../auth/require-permission';
import { notFound } from '../lib/errors';

const id = (req: Request) => {
  const parsed = z.uuid().safeParse(req.params['id']);
  if (!parsed.success) throw notFound('User not found');
  return parsed.data;
};

export function adminUsersRouter(service: UserAdmin): Router {
  const router = Router();
  router.use(requirePermission('admin.users'));
  router.get('/', async (req, res) => {
    res.json({ data: await service.list(req.query) });
  });
  router.get('/options', async (req, res) => {
    res.json({ data: await service.options(currentUser(req)) });
  });
  router.get('/:id', async (req, res) => {
    res.json({ data: await service.detail(currentUser(req), id(req)) });
  });
  router.post('/', async (req, res) => {
    const created = await service.create(req, currentUser(req), req.body);
    res.status(201).location(`/api/v1/admin/users/${created.id}`).json({ data: created });
  });
  router.patch('/:id', async (req, res) => {
    res.json({ data: await service.update(req, currentUser(req), id(req), req.body) });
  });
  return router;
}
