/**
 * API entry point: read config → connect to the database → start listening.
 * On Ctrl+C / container stop it finishes in-flight requests and closes the
 * database connections cleanly ("graceful shutdown").
 */
import { config } from 'dotenv';
import { createApp } from './app';
import { createEntraVerifier } from './auth/entra';
import { EnvError, loadEnv, type Env } from './config/env';
import { createPrismaClient } from './db/client';
import { createLogger } from './lib/logger';
import { mailerFromEnv } from './notifications/mailer';
import { createEmailWorker } from './notifications/worker';
import { SharePointStorage } from './storage/sharepoint';
import { LocalStorage, localStorageRoot, type FileStorage } from './storage/storage';

// Repository-root .env (no-op if absent); ENV_FILE points elsewhere on a server.
config({ path: process.env['ENV_FILE'] ?? '../../.env', quiet: true });

function readEnvOrExit(): Env {
  try {
    return loadEnv();
  } catch (err) {
    console.error(err instanceof EnvError ? err.message : err);
    process.exit(1);
  }
}

const env = readEnvOrExit();

const logger = createLogger(env);
const prisma = createPrismaClient(env.DATABASE_URL);

const verifyEntraToken =
  env.AUTH_MODE === 'entra'
    ? createEntraVerifier({
        tenantId: env.ENTRA_TENANT_ID!, // presence checked by loadEnv
        audiences: [env.ENTRA_API_CLIENT_ID, env.ENTRA_API_AUDIENCE].filter(
          (value): value is string => Boolean(value),
        ),
      })
    : undefined;

if (env.AUTH_MODE === 'dev') {
  logger.warn('AUTH_MODE=dev: test-user sign-in is enabled. Never use this in production.');
}

const storage = await chooseStorage();

/** Local folder (development) or SharePoint, checked before any request is accepted. */
async function chooseStorage(): Promise<FileStorage> {
  if (env.STORAGE_PROVIDER === 'sharepoint') {
    const sharepoint = new SharePointStorage({
      // Presence checked by loadEnv.
      tenantId: (env.SHAREPOINT_TENANT_ID ?? env.ENTRA_TENANT_ID)!,
      clientId: (env.SHAREPOINT_CLIENT_ID ?? env.GRAPH_CLIENT_ID)!,
      clientSecret: (env.SHAREPOINT_CLIENT_SECRET ?? env.GRAPH_CLIENT_SECRET)!,
      siteId: env.SHAREPOINT_SITE_ID!,
      driveId: env.SHAREPOINT_DRIVE_ID,
      rootFolder: env.SHAREPOINT_ROOT_FOLDER,
    });
    try {
      const where = await sharepoint.check();
      logger.info(`Documents: SharePoint, library “${where.library}”, folder “${where.folder}”`);
    } catch (err) {
      logger.fatal(err instanceof Error ? err.message : err, 'SharePoint is not reachable');
      await prisma.$disconnect();
      process.exit(1);
    }
    const left = await prisma.document.count({ where: { storageProvider: 'LOCAL' } });
    if (left > 0) {
      logger.warn(
        `${left} documents are still on this computer and cannot be opened from SharePoint. Run: pnpm storage:move-to-sharepoint`,
      );
    }
    return sharepoint;
  }
  const root = localStorageRoot(env.LOCAL_STORAGE_DIR);
  if (/onedrive/i.test(root)) {
    logger.warn('LOCAL_STORAGE_DIR is inside OneDrive: uploaded resumes would be synced. Move it.');
  }
  if (env.NODE_ENV === 'production') {
    logger.warn('Documents are stored on this server’s disk: set STORAGE_PROVIDER=sharepoint.');
  }
  return new LocalStorage(root);
}

const app = createApp({
  env,
  logger,
  prisma,
  checkDatabase: async () => {
    await prisma.$queryRaw`SELECT 1`;
  },
  storage,
  rateLimits: {
    perMinute: env.RATE_LIMIT_PER_MINUTE,
    uploadsPer10Min: env.RATE_LIMIT_UPLOADS_PER_10_MIN,
  },
  ...(verifyEntraToken ? { verifyEntraToken } : {}),
  ...(env.WEB_DIST_DIR ? { webDist: env.WEB_DIST_DIR } : {}),
});
if (env.WEB_DIST_DIR) logger.info(`Web app: served from ${env.WEB_DIST_DIR}`);

// Express 5 calls this callback with an error if the port cannot be opened
// (e.g. EADDRINUSE: another program already uses it).
const server = app.listen(env.API_PORT, (err?: Error) => {
  if (err) {
    logger.fatal({ err }, `Could not start the API on port ${env.API_PORT}`);
    void prisma.$disconnect().finally(() => process.exit(1));
    return;
  }
  logger.info(`API listening on http://localhost:${env.API_PORT}/api/v1 (${env.NODE_ENV})`);
});

// Emails (Level 11): sent from the outbox in the background; off = they stay queued.
const mailer = mailerFromEnv(env);
const emailWorker = mailer
  ? createEmailWorker(
      prisma,
      mailer,
      {
        webOrigin: env.WEB_ORIGIN,
        maxAgeHours: env.EMAIL_MAX_AGE_HOURS,
        onlyTo: env.EMAIL_ONLY_TO,
      },
      logger,
    )
  : null;
if (emailWorker) {
  emailWorker.start(env.EMAIL_POLL_SECONDS);
  if (env.EMAIL_ONLY_TO) {
    logger.warn(
      `Emails: TEST MODE, only to ${env.EMAIL_ONLY_TO.length} address(es) in EMAIL_ONLY_TO`,
    );
  }
  logger.info(
    `Emails: ${mailer!.kind}${env.EMAIL_PROVIDER === 'smtp-dev' ? ' (Mailpit, http://localhost:8025)' : ''}, from ${mailer!.from}`,
  );
} else {
  logger.warn('Emails: off (EMAIL_PROVIDER=off); they stay queued');
}

let shuttingDown = false;
function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  emailWorker?.stop();
  logger.info(`${signal} received, shutting down`);
  const forceExit = setTimeout(() => process.exit(1), 10_000);
  forceExit.unref();
  server.close(() => {
    void prisma.$disconnect().finally(() => process.exit(0));
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
