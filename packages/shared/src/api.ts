/**
 * The response "envelope" every API endpoint uses (Level 4).
 *
 *   Success:  { "data": ... }
 *   Failure:  { "error": { "code": "NOT_FOUND", "message": "...", "requestId": "..." } }
 *
 * The frontend can therefore always check `"error" in body` and show `message`,
 * and quote `requestId` to support so the matching server log line can be found.
 */

/** Machine-readable error codes. The frontend switches on these, never on messages. */
export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'INVALID_JSON',
  'PAYLOAD_TOO_LARGE',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  /** Allowed, but the user should confirm first (e.g. they already referred this person). */
  'DUPLICATE_WARNING',
  'BUSINESS_RULE',
  'SERVICE_UNAVAILABLE',
  /** Request limits (P1): wait and try again. */
  'TOO_MANY_REQUESTS',
  'INTERNAL_ERROR',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ApiSuccess<T> {
  data: T;
}

/** One problem with one input field, e.g. { path: 'vacancyCount', message: 'Must be at least 1' }. */
export interface FieldIssue {
  path: string;
  message: string;
}

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    requestId: string;
    details?: FieldIssue[];
  };
}

export type ApiResponse<T> = ApiSuccess<T> | ApiErrorBody;

/** GET /api/v1/health — the process is running. */
export interface HealthStatus {
  status: 'ok';
  service: string;
  uptimeSeconds: number;
  time: string;
}

/** GET /api/v1/health/ready — the process can serve traffic (database reachable). */
export interface ReadinessStatus {
  status: 'ready';
  checks: { database: 'up' };
}
