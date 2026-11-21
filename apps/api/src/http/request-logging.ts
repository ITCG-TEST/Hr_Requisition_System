/**
 * Gives every request an ID and logs one line when it finishes.
 *
 * The ID is sent back in the `X-Request-Id` header and inside every error body,
 * so a user can quote it and we can find the exact log line. A caller (e.g. a
 * load balancer) may supply its own ID; it is only accepted if it looks safe.
 */
import { randomUUID } from 'node:crypto';
import { pinoHttp } from 'pino-http';
import type { Logger } from '../lib/logger';

const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,100}$/;

export function requestLogging(logger: Logger) {
  return pinoHttp({
    logger,
    genReqId(req, res) {
      const incoming = req.headers['x-request-id'];
      const id =
        typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
      res.setHeader('X-Request-Id', id);
      return id;
    },
    customLogLevel(_req, res, err) {
      if (err || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      return 'info';
    },
    // Health checks are polled constantly; don't flood the log with them.
    autoLogging: { ignore: (req) => req.url?.startsWith('/api/v1/health') ?? false },
  });
}
