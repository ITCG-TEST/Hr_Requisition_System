/** Helpers for HTTP tests: build the app in memory and capture its log lines. */
import { Writable } from 'node:stream';
import type { Router } from 'express';
import { createApp } from '../../src/app';
import { createLogger } from '../../src/lib/logger';
import type { DatabaseCheck } from '../../src/routes/health';

export const WEB_ORIGIN = 'http://localhost:5173';

export interface LogLine {
  level: number;
  msg: string;
  [key: string]: unknown;
}

export function buildTestApp(
  options: { checkDatabase?: DatabaseCheck; extraRoutes?: Router } = {},
) {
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
    env: { WEB_ORIGIN },
    logger,
    checkDatabase: options.checkDatabase ?? (async () => {}),
    ...(options.extraRoutes ? { extraRoutes: options.extraRoutes } : {}),
  });
  return { app, logs, rawLogs: () => raw.join('') };
}

/** pino level numbers */
export const LEVEL = { info: 30, warn: 40, error: 50 } as const;
