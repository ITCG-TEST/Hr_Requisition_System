/**
 * Admin → Settings (admin.settings) and Email templates (admin.templates), A3.
 *
 *   GET   /admin/settings                       the known settings with who changed them
 *   PATCH /admin/settings                       change some ({ changes: [{ key, value, seenUpdatedAt }] })
 *   GET   /admin/templates                      every email template
 *   GET   /admin/templates/:code                one, with its values and standard wording
 *   PATCH /admin/templates/:code                subject, text, on / off
 *   POST  /admin/templates/:code/preview        the email with made-up values (nothing saved)
 *   POST  /admin/templates/:code/reset          back to the standard wording
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import type { SettingsAdmin } from '../admin/settings-admin';
import { currentUser, requirePermission } from '../auth/require-permission';
import { notFound } from '../lib/errors';

const code = (req: Request) => {
  const parsed = z
    .string()
    .regex(/^[A-Z0-9_]{1,60}$/)
    .safeParse(req.params['code']);
  if (!parsed.success) throw notFound('Template not found');
  return parsed.data;
};

export function adminSettingsRouter(service: SettingsAdmin): Router {
  const router = Router();
  const settings = requirePermission('admin.settings');
  const templates = requirePermission('admin.templates');
  router.get('/settings', settings, async (_req, res) => {
    res.json({ data: await service.view() });
  });
  router.patch('/settings', settings, async (req, res) => {
    res.json({ data: await service.change(req, currentUser(req), req.body) });
  });
  router.get('/templates', templates, async (_req, res) => {
    res.json({ data: await service.templates() });
  });
  router.get('/templates/:code', templates, async (req, res) => {
    res.json({ data: await service.template(code(req)) });
  });
  router.patch('/templates/:code', templates, async (req, res) => {
    res.json({ data: await service.updateTemplate(req, currentUser(req), code(req), req.body) });
  });
  router.post('/templates/:code/preview', templates, async (req, res) => {
    res.json({ data: await service.preview(code(req), req.body) });
  });
  router.post('/templates/:code/reset', templates, async (req, res) => {
    res.json({ data: await service.resetTemplate(req, currentUser(req), code(req), req.body) });
  });
  return router;
}
