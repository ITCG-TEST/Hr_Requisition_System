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
import { LocalStorage, localStorageRoot } from './storage/storage';

config({ path: '../../.env', quiet: true }); // repository-root .env (no-op if absent)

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

const storageRoot = localStorageRoot(env.LOCAL_STORAGE_DIR);
if (/onedrive/i.test(storageRoot)) {
  logger.warn('LOCAL_STORAGE_DIR is inside OneDrive: uploaded resumes would be synced. Move it.');
}
if (env.NODE_ENV === 'production') {
  logger.warn('Documents are stored on this server’s disk (SharePoint storage is not built yet).');
}

const app = createApp({
  env,
  logger,
  prisma,
  checkDatabase: async () => {
    await prisma.$queryRaw`SELECT 1`;
  },
  storage: new LocalStorage(storageRoot),
  ...(verifyEntraToken ? { verifyEntraToken } : {}),
});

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

let shuttingDown = false;
function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`${signal} received, shutting down`);
  const forceExit = setTimeout(() => process.exit(1), 10_000);
  forceExit.unref();
  server.close(() => {
    void prisma.$disconnect().finally(() => process.exit(0));
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
