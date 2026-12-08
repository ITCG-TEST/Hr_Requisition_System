/**
 * Builds the Express application WITHOUT starting it.
 *
 * Keeping "build" separate from "listen" lets tests create the app in memory
 * and send it requests (supertest), with fake dependencies where useful.
 *
 * Order matters — every request passes through these layers top to bottom:
 *   security headers → CORS → request ID + log → JSON body → audit helper
 *   → PUBLIC routes (health, dev sign-in picker)
 *   → authenticate (everything below needs a signed-in user)
 *   → PROTECTED routes → 404 → error handler
 */
import cors from 'cors';
import express, { type Router } from 'express';
import helmet from 'helmet';
import { createListService } from './admin/list-service';
import { createAuditAdmin } from './admin/audit-admin';
import { createSettingsAdmin } from './admin/settings-admin';
import { createUserAdmin } from './admin/user-admin';
import { attachAudit } from './audit/audit-log';
import { authenticate } from './auth/authenticate';
import type { VerifyEntraToken } from './auth/entra';
import { createUserStore } from './auth/user-store';
import type { Env } from './config/env';
import type { PrismaClient } from './db/client';
import { createImportReview } from './imports/import-review';
import { createVerification } from './imports/verification';
import { createImportService } from './imports/import-service';
import { errorHandler, notFoundHandler } from './http/error-handler';
import { requestLogging } from './http/request-logging';
import type { Logger } from './lib/logger';
import { authConfigRouter, devUsersRouter, meRouter } from './routes/auth';
import { healthRouter, type DatabaseCheck } from './routes/health';
import { createHrReferralService } from './referrals/hr-referral-service';
import { createReferralTimelineService } from './referrals/referral-timeline';
import { createReferralService } from './referrals/referral-service';
import { importsRouter } from './routes/imports';
import { verificationRouter } from './routes/verification';
import { adminAuditRouter } from './routes/admin-audit';
import { adminSettingsRouter } from './routes/admin-settings';
import { adminUsersRouter } from './routes/admin-users';
import { applicationsRouter } from './routes/applications';
import { candidatesRouter } from './routes/candidates';
import { createApplicationService } from './candidates/application-service';
import { createCandidateService } from './candidates/candidate-service';
import { listsRouter } from './routes/lists';
import { hrReferralsRouter } from './routes/hr-referrals';
import { referralTimelineRouter } from './routes/referral-timeline';
import { opportunitiesRouter, referralsRouter } from './routes/referrals';
import { requisitionsRouter } from './routes/requisitions';
import { receiveResume } from './storage/resume-upload';
import type { FileStorage } from './storage/storage';
import { createRecruitmentService } from './requisitions/recruitment';
import { createRequisitionService } from './requisitions/requisition-service';
import { createWorkflowService } from './requisitions/workflow';

export const API_PREFIX = '/api/v1';
export const JSON_BODY_LIMIT = '1mb';

export interface AppDeps {
  env: Pick<Env, 'WEB_ORIGIN' | 'AUTH_MODE'>;
  logger: Logger;
  prisma: PrismaClient;
  checkDatabase: DatabaseCheck;
  storage: FileStorage;
  /** Required when AUTH_MODE=entra. */
  verifyEntraToken?: VerifyEntraToken;
  /** Tests only: extra routes that need NO sign-in, mounted before authenticate. */
  extraRoutes?: Router;
  /** Tests only: extra routes that need sign-in, mounted after authenticate. */
  protectedRoutes?: Router;
}

export function createApp(deps: AppDeps) {
  const { env, logger, prisma, checkDatabase, verifyEntraToken } = deps;
  const users = createUserStore(prisma);
  const app = express();

  app.disable('x-powered-by'); // don't advertise "Express" to attackers
  app.set('trust proxy', 1); // behind one reverse proxy in production (real client IP)

  app.use(helmet());
  app.use(cors({ origin: env.WEB_ORIGIN, credentials: true }));
  app.use(requestLogging(logger));
  app.use(express.json({ limit: JSON_BODY_LIMIT }));
  app.use(attachAudit(prisma));

  // ---- public ----
  app.use(`${API_PREFIX}/health`, healthRouter(checkDatabase));
  app.use(`${API_PREFIX}/auth/config`, authConfigRouter(env.AUTH_MODE));
  if (env.AUTH_MODE === 'dev') app.use(`${API_PREFIX}/auth/dev-users`, devUsersRouter(users));
  if (deps.extraRoutes) app.use(API_PREFIX, deps.extraRoutes);

  // ---- signed-in users only ----
  app.use(
    API_PREFIX,
    authenticate({
      mode: env.AUTH_MODE,
      users,
      ...(verifyEntraToken ? { verifyEntraToken } : {}),
    }),
  );
  app.use(`${API_PREFIX}/auth`, meRouter());
  const requisitions = createRequisitionService(prisma);
  const workflow = createWorkflowService(prisma, requisitions);
  const recruitment = createRecruitmentService(prisma, requisitions);
  app.use(`${API_PREFIX}/requisitions`, requisitionsRouter(requisitions, workflow, recruitment));
  const referrals = createReferralService(prisma, deps.storage);
  app.use(`${API_PREFIX}/opportunities`, opportunitiesRouter(referrals));
  app.use(
    `${API_PREFIX}/referrals/manage`,
    hrReferralsRouter(createHrReferralService(prisma, deps.storage)),
  );
  app.use(
    `${API_PREFIX}/referrals/timeline`,
    referralTimelineRouter(createReferralTimelineService(prisma)),
  );
  app.use(`${API_PREFIX}/referrals`, referralsRouter(referrals, receiveResume(prisma)));
  app.use(`${API_PREFIX}/lists`, listsRouter(createListService(prisma)));
  app.use(`${API_PREFIX}/admin/users`, adminUsersRouter(createUserAdmin(prisma)));
  app.use(`${API_PREFIX}/admin/audit`, adminAuditRouter(createAuditAdmin(prisma)));
  app.use(
    `${API_PREFIX}/admin`,
    adminSettingsRouter(createSettingsAdmin(prisma, deps.env.WEB_ORIGIN)),
  );
  const imports = createImportService(prisma, deps.storage);
  const importReview = createImportReview(prisma, imports);
  app.use(`${API_PREFIX}/imports`, importsRouter(imports, importReview, prisma));
  app.use(
    `${API_PREFIX}/verification`,
    verificationRouter(createVerification(prisma), importReview),
  );
  const candidates = createCandidateService(prisma);
  const applications = createApplicationService(prisma, candidates);
  app.use(`${API_PREFIX}/candidates`, candidatesRouter(candidates, applications));
  app.use(`${API_PREFIX}/applications`, applicationsRouter(applications));
  if (deps.protectedRoutes) app.use(API_PREFIX, deps.protectedRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
