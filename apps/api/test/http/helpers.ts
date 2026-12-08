/** Helpers for HTTP tests: build the app in memory and capture its log lines. */
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import type { Router } from 'express';
import { afterAll } from 'vitest';
import type { AuthMode } from '@hr/shared';
import { createApp } from '../../src/app';
import type { VerifyEntraToken } from '../../src/auth/entra';
import type { RateLimits } from '../../src/http/rate-limit';
import { createPrismaClient } from '../../src/db/client';
import { createLogger } from '../../src/lib/logger';
import { LocalStorage, type FileStorage } from '../../src/storage/storage';
import type { DatabaseCheck } from '../../src/routes/health';

export const WEB_ORIGIN = 'http://localhost:5173';

/** One real database connection per test file (the seeded dev users live there). */
export const testPrisma = createPrismaClient();
afterAll(() => testPrisma.$disconnect());

/** Uploaded files go to a temporary folder, removed after the test file. */
export const testStorageRoot = mkdtempSync(join(tmpdir(), 'hr-test-storage-'));
export const testStorage = new LocalStorage(testStorageRoot);
afterAll(() => rmSync(testStorageRoot, { recursive: true, force: true }));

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
  storage?: FileStorage;
  verifyEntraToken?: VerifyEntraToken;
  rateLimits?: RateLimits;
  webDist?: string;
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
    storage: options.storage ?? testStorage,
    ...(options.verifyEntraToken ? { verifyEntraToken: options.verifyEntraToken } : {}),
    ...(options.extraRoutes ? { extraRoutes: options.extraRoutes } : {}),
    ...(options.protectedRoutes ? { protectedRoutes: options.protectedRoutes } : {}),
    // Tests send many requests quickly; limits are tested on their own.
    rateLimits: options.rateLimits ?? { perMinute: 100_000, uploadsPer10Min: 10_000 },
    ...(options.webDist ? { webDist: options.webDist } : {}),
  });
  // One server per test file, on 127.0.0.1 only. Supertest's own server listens on every
  // address of a random port; on Windows that port can also be held for 127.0.0.1 by
  // another program (WSL / Docker forwarding), and a request then hung for 19 seconds.
  const server = createServer(app).listen(0, '127.0.0.1');
  afterAll(() => new Promise<void>((done) => server.close(() => done())));
  return { app: server, logs, rawLogs: () => raw.join('') };
}

/** pino level numbers */
export const LEVEL = { info: 30, warn: 40, error: 50 } as const;
