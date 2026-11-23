/**
 *   GET /api/v1/auth/dev-users  test users for the dev sign-in picker (dev mode only, no sign-in needed)
 *   GET /api/v1/auth/me         the signed-in user, their roles and permissions
 */
import { Router } from 'express';
import type { DevUserOption } from '@hr/shared';
import { currentUser } from '../auth/require-permission';
import type { UserStore } from '../auth/user-store';

export function devUsersRouter(users: UserStore): Router {
  const router = Router();
  router.get('/', async (_req, res) => {
    const data: DevUserOption[] = (await users.listActiveForDevPicker()).map(({ current }) => ({
      employeeCode: current.employeeCode,
      fullName: current.fullName,
      designation: current.designation,
      roles: current.roles,
    }));
    res.json({ data });
  });
  return router;
}

export function meRouter(): Router {
  const router = Router();
  router.get('/me', (req, res) => {
    res.json({ data: currentUser(req) });
  });
  return router;
}
