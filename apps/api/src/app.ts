/**
 * Builds the Express application WITHOUT starting it.
 *
 * Keeping "build" separate from "listen" lets tests create the app in memory
 * and send it requests (supertest), with fake dependencies where useful.
 *
 * Order matters — every request passes through these layers top to bottom:
 *   security headers → CORS → request ID + log → JSON body → routes → 404 → error handler
 */
import cors from 'cors';
import express, { type Router } from 'express';
import helmet from 'helmet';
import type { Env } from './config/env';
import { errorHandler, notFoundHandler } from './http/error-handler';
import { requestLogging } from './http/request-logging';
import type { Logger } from './lib/logger';
import { healthRouter, type DatabaseCheck } from './routes/health';

export const API_PREFIX = '/api/v1';
export const JSON_BODY_LIMIT = '1mb';

export interface AppDeps {
  env: Pick<Env, 'WEB_ORIGIN'>;
  logger: Logger;
  checkDatabase: DatabaseCheck;
  /** Extra routes mounted under /api/v1 before the 404 handler (used by tests). */
  extraRoutes?: Router;
}

export function createApp({ env, logger, checkDatabase, extraRoutes }: AppDeps) {
  const app = express();

  app.disable('x-powered-by'); // don't advertise "Express" to attackers
  app.set('trust proxy', 1); // behind one reverse proxy in production (real client IP)

  app.use(helmet());
  app.use(cors({ origin: env.WEB_ORIGIN, credentials: true }));
  app.use(requestLogging(logger));
  app.use(express.json({ limit: JSON_BODY_LIMIT }));

  app.use(`${API_PREFIX}/health`, healthRouter(checkDatabase));
  if (extraRoutes) app.use(API_PREFIX, extraRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
