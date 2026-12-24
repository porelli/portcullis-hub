/**
 * opEndpoints: maps operation keys to their HTTP API endpoints.
 * - Instance ids map to /api/instances/{id}/op?op_id=
 * - Hub operation keys (_usage, _doctor, etc.) map to their respective endpoints
 */

export interface OpEndpoints {
  record(opId?: string): string;
  stop?: string;
}

/**
 * isSafePollUrl validates that a poll URL is safe to fetch:
 * - Starts with /api/
 * - Contains no path traversal sequences (raw or encoded)
 * - Contains no backslashes or control characters
 * - After URL parsing, still points to same origin and /api/* path
 */
export function isSafePollUrl(poll: string): boolean {
  // Basic string checks before parsing
  if (!poll.startsWith('/api/')) return false;
  if (poll.includes('..')) return false;
  if (poll.includes('%2e') || poll.includes('%2E')) return false;
  if (poll.includes('\\')) return false;

  // Check for ASCII control characters (0-31) or whitespace
  for (let i = 0; i < poll.length; i++) {
    const code = poll.charCodeAt(i);
    if ((code >= 0 && code <= 31) || code === 32) return false;
  }

  // Parse and validate the normalized URL
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
    const url = new URL(poll, base);

    // Must be same origin
    if (url.origin !== base) return false;

    // Normalized pathname must still start with /api/
    if (!url.pathname.startsWith('/api/')) return false;

    // Check for .. segments in the path
    if (url.pathname.includes('/..')) return false;

    return true;
  } catch {
    return false;
  }
}

/**
 * opEndpoints returns the record and optional stop endpoints for an operation key.
 * Each path segment is passed through encodeURIComponent.
 */
export function opEndpoints(key: string): OpEndpoints {
  // _usage maps to storage usage endpoints
  if (key === '_usage') {
    return {
      record: () => '/api/usage/storage/op',
      stop: '/api/usage/storage/op/stop',
    };
  }

  // _doctor maps to doctor scan endpoint (no stop)
  if (key === '_doctor') {
    return {
      record: () => '/api/doctor/op',
    };
  }

  // _folder.<id> maps to folder operation endpoint (no stop)
  if (key.startsWith('_folder.')) {
    const id = key.slice('_folder.'.length);
    return {
      record: () => `/api/folders/${encodeURIComponent(id)}/op`,
    };
  }

  // _domain.<name> maps to domain operation endpoint (no stop)
  if (key.startsWith('_domain.')) {
    const name = key.slice('_domain.'.length);
    return {
      record: () => `/api/domains/${encodeURIComponent(name)}/op`,
    };
  }

  // _server.<id> maps to server operation endpoint (with stop)
  if (key.startsWith('_server.')) {
    const id = key.slice('_server.'.length);
    return {
      record: () => `/api/servers/${encodeURIComponent(id)}/op`,
      stop: `/api/servers/${encodeURIComponent(id)}/op/stop`,
    };
  }

  // Default: instance id maps to instance operation endpoint
  return {
    record: (opId?: string) =>
      `/api/instances/${encodeURIComponent(key)}/op${opId ? `?op_id=${encodeURIComponent(opId)}` : ''}`,
    stop: `/api/instances/${encodeURIComponent(key)}/op/stop`,
  };
}
