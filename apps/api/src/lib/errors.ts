/**
 * AppError = an error we EXPECT and want to show to the user (wrong input,
 * not found, not allowed). Anything else that is thrown is treated as a bug:
 * the user sees a generic message and the details go only to the server log.
 */
import type { ErrorCode, FieldIssue } from '@hr/shared';

export class AppError extends Error {
  override name = 'AppError';

  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: FieldIssue[],
  ) {
    super(message);
  }
}

export const unauthenticated = (message = 'Please sign in to continue') =>
  new AppError(401, 'UNAUTHENTICATED', message);
export const notFound = (message = 'Not found') => new AppError(404, 'NOT_FOUND', message);
export const forbidden = (message = 'You do not have permission to do this') =>
  new AppError(403, 'FORBIDDEN', message);
/** The request is well-formed but a business rule stops it (e.g. no reporting manager). */
export const businessRule = (message: string) => new AppError(422, 'BUSINESS_RULE', message);
export const conflict = (message: string) => new AppError(409, 'CONFLICT', message);
export const serviceUnavailable = (message = 'Service temporarily unavailable') =>
  new AppError(503, 'SERVICE_UNAVAILABLE', message);
