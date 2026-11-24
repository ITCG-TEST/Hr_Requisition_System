/**
 * The ONE way the web app talks to the API.
 *
 * - Adds the sign-in information to every request (dev: X-Dev-User header).
 * - Unwraps the standard envelope: returns `data`, or throws an ApiError
 *   carrying the server's code, message, field details and request ID.
 * - Tells the sign-in state when the server says "401 — not signed in".
 */
import { DEV_USER_HEADER, type ApiErrorBody, type ErrorCode, type FieldIssue } from '@hr/shared';

export const API_BASE = '/api/v1';

export class ApiError extends Error {
  override name = 'ApiError';
  constructor(
    readonly status: number,
    readonly code: ErrorCode | 'NETWORK_ERROR',
    message: string,
    readonly requestId?: string,
    readonly details: FieldIssue[] = [],
  ) {
    super(message);
  }
}

let devUser: string | null = null;
let getAccessToken: (() => Promise<string>) | null = null;
let onUnauthenticated: (() => void) | null = null;

/**
 * Set by the sign-in state (AuthProvider):
 *   devUser         development: the chosen test user (X-Dev-User header)
 *   getAccessToken  Microsoft: a fresh access token for each call (Authorization: Bearer)
 */
export function setApiSession(options: {
  devUser?: string | null;
  getAccessToken?: (() => Promise<string>) | null;
  onUnauthenticated: () => void;
}) {
  devUser = options.devUser ?? null;
  getAccessToken = options.getAccessToken ?? null;
  onUnauthenticated = options.onUnauthenticated;
}

export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  // A form with a file: the browser must set the type itself (it adds the part boundary).
  const isForm = init.body instanceof FormData;
  if (init.body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  if (devUser) headers[DEV_USER_HEADER] = devUser;
  if (getAccessToken) {
    try {
      headers['Authorization'] = `Bearer ${await getAccessToken()}`;
    } catch {
      onUnauthenticated?.();
      throw new ApiError(401, 'UNAUTHENTICATED', 'Your sign-in has ended. Please sign in again.');
    }
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: init.method ?? 'GET',
      headers,
      ...(init.body !== undefined
        ? { body: isForm ? (init.body as FormData) : JSON.stringify(init.body) }
        : {}),
      ...(init.signal ? { signal: init.signal } : {}),
    });
  } catch {
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      'Cannot reach the server. Check your connection and try again.',
    );
  }

  const body = (await response.json().catch(() => null)) as { data: T } | ApiErrorBody | null;

  if (!response.ok || !body || 'error' in body) {
    const error =
      body && 'error' in body
        ? new ApiError(
            response.status,
            body.error.code,
            body.error.message,
            body.error.requestId,
            body.error.details,
          )
        : new ApiError(
            response.status,
            'INTERNAL_ERROR',
            'Something went wrong. Please try again later.',
          );
    if (response.status === 401) onUnauthenticated?.();
    throw error;
  }
  return body.data;
}
