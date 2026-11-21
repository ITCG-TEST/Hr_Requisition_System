/**
 * Structured (JSON) logging with pino. In development the output is made
 * human-readable with pino-pretty. Secrets are never written to the log.
 */
import { pino, type DestinationStream, type Logger } from 'pino';
import type { Env } from '../config/env';

export type { Logger };

/** `destination` lets tests capture log lines; normally logs go to stdout. */
export function createLogger(
  env: Pick<Env, 'NODE_ENV' | 'LOG_LEVEL'>,
  destination?: DestinationStream,
): Logger {
  const options: pino.LoggerOptions = {
    level: env.LOG_LEVEL,
    base: { service: 'hr-api' },
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
      censor: '[redacted]',
    },
  };
  if (destination) return pino(options, destination);
  if (env.NODE_ENV === 'development') {
    options.transport = { target: 'pino-pretty', options: { translateTime: 'SYS:HH:MM:ss' } };
  }
  return pino(options);
}
