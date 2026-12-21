import createClient from 'openapi-fetch';
import type { paths } from './schema';

/**
 * Session loss callback and detection.
 *
 * Session loss is detected when:
 * 1. Response type is 'opaqueredirect' (forward-auth redirect with redirect: 'manual')
 * 2. Final response URL origin differs from location origin
 * 3. 2xx response with non-JSON Content-Type on an /api/ URL (HTML sign-in page)
 *
 * Default behavior is location.reload(); register a custom callback with onSessionLost().
 */
let sessionLostCallback: (() => void) | null = null;
let sessionLostFired = false;

export function onSessionLost(callback: () => void): void {
  sessionLostCallback = callback;
  sessionLostFired = false; // Reset when callback is registered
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

/**
 * Custom fetch wrapper that:
 * - Sets redirect: 'manual' to detect forward-auth redirects
 * - Sets Content-Type: application/json for non-GET requests (except FormData)
 * - Detects session loss and fires callback
 */
async function fetchWithSessionDetection(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const fetchInit: RequestInit = {
    ...init,
    redirect: 'manual',
  };

  // Set Content-Type: application/json for non-GET requests with non-FormData body
  if (init?.method && init.method !== 'GET' && init.body) {
    const isFormData = init.body instanceof FormData;
    if (!isFormData) {
      fetchInit.headers = {
        ...fetchInit.headers,
        'Content-Type': 'application/json',
      };
    }
  }

  const response = await fetch(input, fetchInit);

  // Extract the pathname from the input URL (handle both string and Request/URL)
  let pathname: string;
  if (typeof input === 'string') {
    pathname = input.startsWith('http') ? new URL(input).pathname : input;
  } else if (input instanceof URL) {
    pathname = input.pathname;
  } else {
    // Request object
    pathname = input.url.startsWith('http') ? new URL(input.url).pathname : input.url;
  }

  // Session loss case 1: opaque redirect (forward-auth with redirect: 'manual')
  if (response.type === 'opaqueredirect') {
    fireSessionLost();
    return response;
  }

  // Session loss case 2: cross-origin final URL
  if (response.url) {
    try {
      const responseURL = new URL(response.url);
      const locationOrigin = new URL(location.href).origin;
      if (responseURL.origin !== locationOrigin) {
        fireSessionLost();
        return response;
      }
    } catch {
      // URL parsing failed, ignore this check
    }
  }

  // Session loss case 3: 2xx with non-JSON Content-Type on /api/ URL
  // (forward-auth serving HTML sign-in page)
  // Return a fake JSON response to prevent openapi-fetch parse errors
  if (
    pathname.startsWith('/api/') &&
    response.ok &&
    response.status !== 204
  ) {
    const contentType = response.headers.get('content-type');
    if (contentType && !contentType.includes('application/json')) {
      fireSessionLost();
      // Return empty JSON response (don't try to consume the original body)
      return new Response('{}', {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  }

  return response;
}

// Create the API client
export const api = createClient<paths>({
  baseUrl: '',
  credentials: 'same-origin',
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
  if (response.error && typeof response.error === 'string') {
    const trimmed = response.error.trim().substring(0, 200);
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
