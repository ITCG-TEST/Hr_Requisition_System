/**
 * The ONE place that turns errors into HTTP responses.
 *
 * Routes simply `throw`; Express 5 forwards thrown errors (and rejected
 * promises) here. Expected errors keep their message; unexpected ones are
 * logged in full but the user only sees "Something went wrong".
 */
import type { ErrorRequestHandler, RequestHandler, Response } from 'express';
import { ZodError } from 'zod';
import type { ApiErrorBody, ErrorCode, FieldIssue } from '@hr/shared';
import { AppError } from '../lib/errors';

function sendError(
  res: Response,
  status: number,
  code: ErrorCode,
  message: string,
  details?: FieldIssue[],
) {
  const body: ApiErrorBody = {
    error: { code, message, requestId: String(res.req.id), ...(details ? { details } : {}) },
  };
  res.status(status).json(body);
}

/** No route matched → 404 in the standard format (never Express's HTML page). */
export const notFoundHandler: RequestHandler = (req, res) => {
  sendError(res, 404, 'NOT_FOUND', `No endpoint ${req.method} ${req.path}`);
};

/** Errors raised by express.json() carry a `type` field. */
function bodyParserError(err: unknown): { type: string } | undefined {
  if (typeof err === 'object' && err !== null && 'type' in err && typeof err.type === 'string') {
    return err as { type: string };
  }
  return undefined;
}

export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }

  if (err instanceof AppError) {
    if (err.status >= 500) req.log.error({ err }, err.message);
    sendError(res, err.status, err.code, err.message, err.details);
    return;
  }

  if (err instanceof ZodError) {
    const details = err.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    sendError(res, 400, 'VALIDATION_ERROR', 'Some fields are missing or invalid', details);
    return;
  }

  const parserError = bodyParserError(err);
  if (parserError?.type === 'entity.parse.failed') {
    sendError(res, 400, 'INVALID_JSON', 'The request body is not valid JSON');
    return;
  }
  if (parserError?.type === 'entity.too.large') {
    sendError(res, 413, 'PAYLOAD_TOO_LARGE', 'The request body is too large');
    return;
  }

  req.log.error({ err }, 'Unhandled error');
  sendError(res, 500, 'INTERNAL_ERROR', 'Something went wrong. Please try again later.');
};
