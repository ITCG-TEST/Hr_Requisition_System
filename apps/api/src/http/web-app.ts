/**
 * Serving the built web app from the API (P1, D-049), so production is one program on one
 * address: /api/v1/... is the API, everything else is the web app.
 *   - Files with a fingerprint in the name (assets/…): cached for a year.
 *   - Any other page address: index.html, never cached, so a new version shows at once.
 * Optional: without WEB_DIST_DIR a separate web server (or Vite in development) serves it.
 */
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import express, { Router } from 'express';

export function webAppRouter(dir: string): Router {
  const root = resolve(dir);
  const index = join(root, 'index.html');
  if (!existsSync(index)) {
    throw new Error(`WEB_DIST_DIR: ${index} not found. Run: pnpm --filter @hr/web build`);
  }
  const router = Router();
  router.use('/assets', express.static(join(root, 'assets'), { immutable: true, maxAge: '365d' }));
  // An old or wrong asset name: a plain 404, not the page.
  router.use('/assets', (_req, res) => res.status(404).end());
  router.use(express.static(root, { index: false, maxAge: '1h' }));
  router.get(/.*/, (req, res, next) => {
    if (req.path.startsWith('/api/') || !req.accepts('html')) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(index);
  });
  return router;
}
