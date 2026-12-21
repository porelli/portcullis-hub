import createClient from 'openapi-fetch';
import type { components, paths } from './schema';

export type { components, paths };

/** GET /api/session: the signed-in caller's runtime page values (ruling R7). */
export type Session = components['schemas']['Session'];
export type SessionImpersonation = components['schemas']['SessionImpersonation'];

/**
 * Session loss detection.
 *
 * A call has lost its session when its response is:
 * 1. an opaque redirect (`response.type === 'opaqueredirect'`, a forward-auth
 *    redirect seen through `redirect: 'manual'`);
 * 2. a response whose final URL is on another origin than `location.origin`;
 * 3. a 2xx answer with a non-JSON Content-Type to an `/api/` call (a sign-in
 *    page served in place of the API).
 *
 * Every case has the same outcome: the session-lost handler runs once (the
 * callback registered with onSessionLost(), or `location.reload()` when none
 * is registered), and the call rejects with SessionLostError. Callers never
 * get data from a session-lost response.
 */
export class SessionLostError extends Error {
  constructor() {
    super('Session lost');
    this.name = 'SessionLostError';
  }
}

let sessionLostCallback: (() => void) | null = null;
let sessionLostFired = false;

export function onSessionLost(callback: () => void): void {
  sessionLostCallback = callback;
  sessionLostFired = false; // a new handler gets its own single call
}

function fireSessionLost(): void {
  if (sessionLostFired) return;
  sessionLostFired = true;

  if (sessionLostCallback) {
    sessionLostCallback();
  } else {
    location.reload();
  }
}

function isSessionLost(request: Request, response: Response): boolean {
  if (response.type === 'opaqueredirect') return true;

  if (response.url) {
    let finalOrigin: string | null = null;
    try {
      finalOrigin = new URL(response.url).origin;
    } catch {
      finalOrigin = null;
    }
    if (finalOrigin !== null && finalOrigin !== location.origin) return true;
  }

  const pathname = new URL(request.url, location.href).pathname;
  if (pathname.startsWith('/api/') && response.ok && response.status !== 204) {
    const contentType = response.headers.get('content-type');
    if (contentType && !contentType.toLowerCase().includes('application/json')) {
      return true;
    }
  }

  return false;
}

/**
 * The fetch openapi-fetch calls. openapi-fetch 0.13 always calls it as
 * `fetch(request, requestInitExt)`: the Request already carries the method,
 * body and Content-Type (openapi-fetch sets application/json on every
 * non-FormData body), and the second argument is undefined in a browser.
 * This adds `redirect: 'manual'` so a forward-auth redirect is visible.
 */
async function fetchWithSessionDetection(input: Request, init?: RequestInit): Promise<Response> {
  const response = await fetch(input, { ...init, redirect: 'manual' });
  if (isSessionLost(input, response)) {
    fireSessionLost();
    throw new SessionLostError();
  }
  return response;
}

// Create the API client
export const api = createClient<paths>({
  baseUrl: '',
  credentials: 'same-origin',
  redirect: 'manual',
  fetch: fetchWithSessionDetection,
});

/**
 * API Error class with status code and optional error kind.
 */
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public kind?: string
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * Unwrap an openapi-fetch response or throw ApiError.
 *
 * Handles:
 * - Success responses (returns data)
 * - JSON {error, error_kind} responses (from Hub's JSON error format)
 * - text/plain 4xx/5xx responses (from Hub's http.Error calls)
 * - 204 No Content (returns undefined)
 * - Other error responses
 */
export async function unwrap<T>(response: Awaited<ReturnType<typeof api.GET>>): Promise<T> {
  // Success case
  if (response.data !== undefined) {
    return response.data as T;
  }

  // Check if it's a 204 No Content (no body expected)
  if (response.response && response.response.status === 204) {
    return undefined as T;
  }

  // Error case - need to determine the error type
  const httpResponse = response.response;
  if (!httpResponse) {
    throw new ApiError('No response', 0);
  }

  const status = httpResponse.status;
  const contentType = httpResponse.headers.get('content-type') || '';

  // For JSON responses, try to extract {error, error_kind}
  if (contentType.includes('application/json')) {
    // The response body may have been consumed by openapi-fetch
    // Try to get it from response.error if it's a parse error
    if (response.error) {
      // Check if it's a JSON response that openapi-fetch successfully parsed
      const errorBody = response.error as any;
      if (errorBody && typeof errorBody === 'object' && 'error' in errorBody) {
        const message = errorBody.error || 'Unknown error';
        const kind = errorBody.error_kind;
        throw new ApiError(message, status, kind);
      }
      // If it's a SyntaxError (malformed JSON), report it as such
      if (errorBody instanceof SyntaxError) {
        throw new ApiError('Invalid JSON response', status);
      }
    }

    // Try to read the body if it hasn't been consumed yet
    try {
      const clone = httpResponse.clone();
      const body = await clone.json();
      if (body && typeof body === 'object' && 'error' in body) {
        const message = body.error || 'Unknown error';
        const kind = body.error_kind;
        throw new ApiError(message, status, kind);
      }
    } catch (err) {
      // Body was already consumed or invalid JSON
      if (err instanceof ApiError) {
        throw err;
      }
      // For malformed JSON with correct Content-Type, throw a parse error
      throw new ApiError('Invalid JSON response', status);
    }
  }

  // Handle text/plain or other non-JSON error responses
  // The body may have been consumed by openapi-fetch, so try to get the error
  // (typed as the JSON Error schema, but a text body arrives as a string)
  const rawError: unknown = response.error;
  if (rawError && typeof rawError === 'string') {
    const trimmed = rawError.trim().substring(0, 200);
    throw new ApiError(trimmed || 'Unknown error', status);
  }

  // Try to read the body as text
  try {
    const clone = httpResponse.clone();
    const text = await clone.text();
    const trimmed = text.trim().substring(0, 200);
    throw new ApiError(trimmed || 'Unknown error', status);
  } catch (err) {
    if (err instanceof ApiError) {
      throw err;
    }
    throw new ApiError('Could not read error response', status);
  }
}
