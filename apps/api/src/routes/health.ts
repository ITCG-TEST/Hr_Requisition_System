/**
 * Health endpoints, used by Docker / the hosting platform / monitoring.
 *
 *   GET /api/v1/health        "liveness":  is the process running?  (never touches the DB)
 *   GET /api/v1/health/ready  "readiness": can it serve requests?  (checks the database)
 */
import { Router } from 'express';
import type { HealthStatus, ReadinessStatus } from '@hr/shared';
import { APP_NAME } from '@hr/shared';
import { serviceUnavailable } from '../lib/errors';

export type DatabaseCheck = () => Promise<void>;

export function healthRouter(checkDatabase: DatabaseCheck): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    const data: HealthStatus = {
      status: 'ok',
      service: APP_NAME,
      uptimeSeconds: Math.round(process.uptime()),
      time: new Date().toISOString(),
    };
    res.json({ data });
  });

  router.get('/ready', async (req, res) => {
    try {
      await checkDatabase();
    } catch (err) {
      // Log the real reason; never send database details to the caller.
      req.log.error({ err }, 'Readiness check failed: database unreachable');
      throw serviceUnavailable('Database is not reachable');
    }
    const data: ReadinessStatus = { status: 'ready', checks: { database: 'up' } };
    res.json({ data });
  });

  return router;
}
