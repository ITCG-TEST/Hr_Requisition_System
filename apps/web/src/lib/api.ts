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

interface RequestOptions {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
}

/** Sends a request with the sign-in information. */
async function send(path: string, init: RequestOptions): Promise<Response> {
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

  try {
    return await fetch(`${API_BASE}${path}`, {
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
}

function toError(response: Response, body: object | null): ApiError {
  if (response.status === 401) onUnauthenticated?.();
  if (body && 'error' in body) {
    const { error } = body as ApiErrorBody;
    return new ApiError(response.status, error.code, error.message, error.requestId, error.details);
  }
  return new ApiError(
    response.status,
    'INTERNAL_ERROR',
    'Something went wrong. Please try again later.',
  );
}

export async function api<T>(path: string, init: RequestOptions = {}): Promise<T> {
  const response = await send(path, init);
  const body = (await response.json().catch(() => null)) as { data: T } | ApiErrorBody | null;
  if (!response.ok || !body || 'error' in body) throw toError(response, body);
  return body.data;
}

/**
 * Downloads a file. A plain link cannot do this: the sign-in information has to
 * be sent with the request.
 */
export async function download(path: string, fallbackName: string): Promise<void> {
  const response = await send(path, {});
  if (!response.ok) {
    throw toError(response, (await response.json().catch(() => null)) as object | null);
  }
  const name = /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1];
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = name ?? fallbackName;
  document.body.append(link);
  link.click();
  link.remove();
  // Some browsers read the file a moment after the click.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
