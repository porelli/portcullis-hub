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
