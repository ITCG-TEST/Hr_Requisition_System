/** Helpers for HTTP tests: build the app in memory and capture its log lines. */
import { Writable } from 'node:stream';
import type { Router } from 'express';
import { afterAll } from 'vitest';
import type { AuthMode } from '@hr/shared';
import { createApp } from '../../src/app';
import type { VerifyEntraToken } from '../../src/auth/entra';
import { createPrismaClient } from '../../src/db/client';
import { createLogger } from '../../src/lib/logger';
import type { DatabaseCheck } from '../../src/routes/health';

export const WEB_ORIGIN = 'http://localhost:5173';

/** One real database connection per test file (the seeded dev users live there). */
export const testPrisma = createPrismaClient();
afterAll(() => testPrisma.$disconnect());

export interface LogLine {
  level: number;
  msg: string;
  [key: string]: unknown;
}

export interface TestAppOptions {
  checkDatabase?: DatabaseCheck;
  extraRoutes?: Router;
  protectedRoutes?: Router;
  authMode?: AuthMode;
  verifyEntraToken?: VerifyEntraToken;
}

export function buildTestApp(options: TestAppOptions = {}) {
  const logs: LogLine[] = [];
  const raw: string[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _encoding, done) {
      const text = chunk.toString();
      raw.push(text);
      logs.push(JSON.parse(text) as LogLine);
      done();
    },
  });
  const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'info' }, destination);
  const app = createApp({
    env: { WEB_ORIGIN, AUTH_MODE: options.authMode ?? 'dev' },
    logger,
    prisma: testPrisma,
    checkDatabase: options.checkDatabase ?? (async () => {}),
    ...(options.verifyEntraToken ? { verifyEntraToken: options.verifyEntraToken } : {}),
    ...(options.extraRoutes ? { extraRoutes: options.extraRoutes } : {}),
    ...(options.protectedRoutes ? { protectedRoutes: options.protectedRoutes } : {}),
  });
  return { app, logs, rawLogs: () => raw.join('') };
}

/** pino level numbers */
export const LEVEL = { info: 30, warn: 40, error: 50 } as const;
