import createClient from 'openapi-fetch';
import type { paths } from './schema';

// Session loss callback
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

// Custom fetch wrapper that detects session loss
async function fetchWithSessionDetection(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  // Set redirect: 'manual' to detect redirects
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

  // Detect session loss:
  // 1. Opaque redirect (type === 'opaqueredirect')
  // 2. Final URL origin differs from location origin
  // 3. 2xx with non-JSON Content-Type on /api/ call

  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

  if (response.type === 'opaqueredirect') {
    fireSessionLost();
    return response;
  }

  if (response.url && new URL(response.url).origin !== location.origin) {
    fireSessionLost();
    return response;
  }

  if (
    url.startsWith('/api/') &&
    response.ok &&
    response.status !== 204
  ) {
    const contentType = response.headers.get('content-type');
    if (contentType && !contentType.includes('application/json')) {
      fireSessionLost();
      // Return empty JSON to avoid parse errors
      return new Response('{}', {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  }

  return response;
}

// Create the base API client
const baseClient = createClient<paths>({
  baseUrl: '',
  credentials: 'same-origin',
  fetch: fetchWithSessionDetection,
});

// Wrap client methods to catch JSON parse errors from session loss
function wrapMethod<T extends (...args: any[]) => Promise<any>>(method: T): T {
  return (async (...args: any[]) => {
    try {
      return await method(...args);
    } catch (error) {
      // If it's a JSON parse error on an /api/ call, it might be session loss
      // that we didn't catch (e.g., the check didn't work as expected)
      // Fire session lost and return empty result
      if (error instanceof SyntaxError && error.message.includes('JSON')) {
        fireSessionLost();
        return { data: undefined, error: undefined, response: new Response('{}') };
      }
      throw error;
    }
  }) as T;
}

// Wrapped API client
export const api = {
  GET: wrapMethod(baseClient.GET.bind(baseClient)),
  POST: wrapMethod(baseClient.POST.bind(baseClient)),
  PUT: wrapMethod(baseClient.PUT.bind(baseClient)),
  PATCH: wrapMethod(baseClient.PATCH.bind(baseClient)),
  DELETE: wrapMethod(baseClient.DELETE.bind(baseClient)),
  OPTIONS: wrapMethod(baseClient.OPTIONS.bind(baseClient)),
  HEAD: wrapMethod(baseClient.HEAD.bind(baseClient)),
  TRACE: wrapMethod(baseClient.TRACE.bind(baseClient)),
};

// API Error class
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

// Unwrap function that throws ApiError from response
export function unwrap<T>(response: any): T {
  if (response.error) {
    // Handle {error, error_kind} format
    const errorData = response.error;
    if (typeof errorData === 'object' && errorData !== null) {
      const message = errorData.error || 'Unknown error';
      const kind = errorData.error_kind;
      throw new ApiError(message, response.response?.status || 500, kind);
    }
    throw new ApiError('Unknown error', response.response?.status || 500);
  }

  return response.data as T;
}
