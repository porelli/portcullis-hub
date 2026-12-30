import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type * as Client from './client';

const server = setupServer();

// The session-lost state is module-scoped, so every test gets a fresh module.
let api: typeof Client.api;
let ApiError: typeof Client.ApiError;
let SessionLostError: typeof Client.SessionLostError;
let unwrap: typeof Client.unwrap;
let onSessionLost: typeof Client.onSessionLost;
let sessionIsLost: typeof Client.sessionIsLost;

beforeEach(async () => {
  vi.resetModules();
  ({ api, ApiError, SessionLostError, unwrap, onSessionLost, sessionIsLost } = await import('./client'));
  server.listen({ onUnhandledRequest: 'error' });
});

afterEach(() => {
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  server.resetHandlers();
  server.close();
});

/** A Response with read-only fields (type, status, url) forced, as a browser would produce. */
function fakeResponse(
  body: string | null,
  init: ResponseInit,
  fields: { type?: ResponseType; status?: number; url?: string }
): Response {
  const r = new Response(body, init);
  for (const [k, v] of Object.entries(fields)) {
    Object.defineProperty(r, k, { value: v });
  }
  return r;
}

describe('API client', () => {
  describe('Content-Type handling', () => {
    it('sends Content-Type: application/json on POST with JSON body', async () => {
      let contentType: string | null = null;

      server.use(
        http.post('/api/test', async ({ request }) => {
          contentType = request.headers.get('content-type');
          return HttpResponse.json({ ok: true });
        })
      );

      await api.POST('/api/test', { body: { foo: 'bar' } });

      expect(contentType).toBe('application/json');
    });

    it('does not set Content-Type: application/json on FormData POST', async () => {
      let contentType: string | null = null;

      server.use(
        http.post('/api/test', async ({ request }) => {
          contentType = request.headers.get('content-type');
          return HttpResponse.json({ ok: true });
        })
      );

      const formData = new FormData();
      formData.append('file', 'test');

      await api.POST('/api/test', { body: formData as any });

      // FormData should set multipart/form-data automatically
      expect(contentType).toMatch(/^multipart\/form-data/);
    });

    it('sends Content-Type: application/json on bodiless writes (the Hub refuses them 415 without it)', async () => {
      const seen: Record<string, string | null> = {};
      const record =
        (method: string) =>
        async ({ request }: { request: Request }) => {
          seen[method] = request.headers.get('content-type');
          return HttpResponse.json({ ok: true });
        };
      server.use(
        http.post('/api/test', record('POST')),
        http.delete('/api/test', record('DELETE')),
        http.put('/api/test', record('PUT')),
        http.get('/api/test', record('GET'))
      );

      await api.POST('/api/test', {});
      await api.DELETE('/api/test', {});
      await api.PUT('/api/test', {});
      await api.GET('/api/test', {});

      expect(seen.POST).toBe('application/json');
      expect(seen.DELETE).toBe('application/json');
      expect(seen.PUT).toBe('application/json');
      // A read carries no Content-Type.
      expect(seen.GET).toBeNull();
    });

    it('handles multipart /api/directory/import/review without JSON Content-Type', async () => {
      const sessionLostCallback = vi.fn();
      onSessionLost(sessionLostCallback);

      server.use(
        http.post('/api/directory/import/review', async () => {
          return new HttpResponse('OK', {
            status: 200,
            headers: { 'Content-Type': 'text/plain' },
          });
        })
      );

      const formData = new FormData();
      formData.append('file', 'test.csv');

      // 2xx non-JSON on /api/ is session loss; the multipart endpoint isn't special-cased
      await expect(api.POST('/api/directory/import/review', { body: formData as any })).rejects.toBeInstanceOf(
        SessionLostError
      );
      expect(sessionLostCallback).toHaveBeenCalledOnce();
    });
  });

  describe('Error handling', () => {
    it('unwrap throws ApiError with status and kind from JSON {error, error_kind}', async () => {
      server.use(
        http.post('/api/test', () => {
          return HttpResponse.json({ error: 'Platform not found', error_kind: 'no_platform' }, { status: 409 });
        })
      );

      const response = await api.POST('/api/test', { body: {} });

      await expect(unwrap(response)).rejects.toThrow(ApiError);

      try {
        await unwrap(response);
      } catch (err) {
        expect(err).toBeInstanceOf(ApiError);
        expect((err as ApiError).status).toBe(409);
        expect((err as ApiError).kind).toBe('no_platform');
        expect((err as ApiError).message).toBe('Platform not found');
      }
    });

    it('ApiError carries field and code', async () => {
      server.use(
        http.post('/api/test', () =>
          HttpResponse.json(
            {
              error: 'hostname office-a.example.org (host router office) is already used by instance files-a',
              field: 'hosts.office',
              code: 'in_use',
            },
            { status: 409 }
          )
        ),
        http.post('/api/form', () =>
          HttpResponse.json(
            { error: 'the template changed while creating: try again', field: '', code: 'syncing' },
            { status: 409 }
          )
        ),
        http.post('/api/plain', () =>
          HttpResponse.json({ error: 'Platform not found', error_kind: 'no_platform' }, { status: 409 })
        ),
        http.post(
          '/api/text',
          () => new HttpResponse('busy', { status: 503, headers: { 'Content-Type': 'text/plain' } })
        ),
        http.post('/api/junk', () => HttpResponse.json({ error: 'refused', field: 42, code: ['x'] }, { status: 400 }))
      );
      const caught = async (path: string): Promise<Client.ApiError> => {
        const response = await api.POST(path as '/api/test', { body: {} });
        try {
          await unwrap(response);
        } catch (err) {
          expect(err).toBeInstanceOf(ApiError);
          return err as Client.ApiError;
        }
        throw new Error('no ApiError');
      };

      const named = await caught('/api/test');
      expect(named.status).toBe(409);
      expect(named.message).toBe(
        'hostname office-a.example.org (host router office) is already used by instance files-a'
      );
      expect(named.field).toBe('hosts.office');
      expect(named.code).toBe('in_use');

      // "" is the form as a whole: kept as "", not dropped.
      const form = await caught('/api/form');
      expect(form.field).toBe('');
      expect(form.code).toBe('syncing');

      const plain = await caught('/api/plain');
      expect(plain.field).toBeUndefined();
      expect(plain.code).toBeUndefined();
      expect(plain.kind).toBe('no_platform');

      const text = await caught('/api/text');
      expect(text.field).toBeUndefined();
      expect(text.code).toBeUndefined();

      // Only strings are taken.
      const junk = await caught('/api/junk');
      expect(junk.message).toBe('refused');
      expect(junk.field).toBeUndefined();
      expect(junk.code).toBeUndefined();
    });

    it('ApiError keeps an OpError body as details', async () => {
      server.use(
        http.post('/api/op', () =>
          HttpResponse.json(
            {
              error: 'Bind for 0.0.0.0:8123 failed: port is already allocated',
              op: 'enable',
              output: 'Error response from daemon: driver failed programming external connectivity',
              hint: 'Port 8123 is used by another app.',
              hint_action: 'ports',
              rolled_back: true,
            },
            { status: 500 }
          )
        ),
        http.post('/api/plain', () => HttpResponse.json({ error: 'refused' }, { status: 409 })),
        http.post('/api/junk', () =>
          HttpResponse.json(
            { error: 'refused', op: 7, output: ['x'], hint: {}, hint_action: 'reboot', rolled_back: 'yes' },
            { status: 409 }
          )
        )
      );
      const caught = async (path: string): Promise<Client.ApiError> => {
        const response = await api.POST(path as '/api/test', { body: {} });
        try {
          await unwrap(response);
        } catch (err) {
          expect(err).toBeInstanceOf(ApiError);
          return err as Client.ApiError;
        }
        throw new Error('no ApiError');
      };
      const op = await caught('/api/op');
      expect(op.message).toBe('Bind for 0.0.0.0:8123 failed: port is already allocated');
      expect(op.details).toEqual({
        op: 'enable',
        output: 'Error response from daemon: driver failed programming external connectivity',
        hint: 'Port 8123 is used by another app.',
        hint_action: 'ports',
        rolled_back: true,
      });
      // No OpError fields: no details.
      expect((await caught('/api/plain')).details).toBeUndefined();
      // Only the right types (and a known hint_action) are kept.
      expect((await caught('/api/junk')).details).toBeUndefined();
    });

    it('a busy 409 (the running op record) is never an OpError', async () => {
      server.use(
        http.post('/api/busy', () =>
          HttpResponse.json(
            {
              op: 'backup',
              op_id: '0123456789abcdef',
              at: '2026-12-22T09:00:00Z',
              ok: false,
              running: true,
              steps: [],
            },
            { status: 409 }
          )
        ),
        // A record that ended failed (its error set) is still a record, not this request's failure.
        http.post('/api/busy-err', () =>
          HttpResponse.json({ op: 'restart', op_id: 'fedcba', running: true, error: 'x', output: 'y' }, { status: 409 })
        )
      );
      for (const path of ['/api/busy', '/api/busy-err']) {
        const response = await api.POST(path as '/api/test', { body: {} });
        const err = await unwrap(response).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(ApiError);
        const e = err as Client.ApiError;
        expect(e.status).toBe(409);
        expect(e.kind).toBe('busy'); // BUSY_KIND
        expect(e.details).toBeUndefined();
        expect(e.message).toMatch(/^another operation is running: (backup|restart)\./);
      }
      const busy = (await unwrap(await api.POST('/api/busy' as '/api/test', { body: {} })).catch(
        (e: unknown) => e
      )) as Client.ApiError;
      expect(busy.busyOpId).toBe('0123456789abcdef');
    });

    it('unwrap throws ApiError from text/plain 4xx (not session loss)', async () => {
      server.use(
        http.post('/api/test', () => {
          return new HttpResponse('busy', {
            status: 503,
            headers: { 'Content-Type': 'text/plain' },
          });
        })
      );

      const response = await api.POST('/api/test', { body: {} });

      await expect(unwrap(response)).rejects.toThrow(ApiError);

      try {
        await unwrap(response);
      } catch (err) {
        expect(err).toBeInstanceOf(ApiError);
        expect((err as ApiError).status).toBe(503);
        expect((err as ApiError).message).toBe('busy');
        expect((err as ApiError).kind).toBeUndefined();
      }
    });

    it('unwrap trims text/plain error to max 200 chars', async () => {
      const longText = 'a'.repeat(500);

      server.use(
        http.post('/api/test', () => {
          return new HttpResponse(longText, {
            status: 500,
            headers: { 'Content-Type': 'text/plain' },
          });
        })
      );

      const response = await api.POST('/api/test', { body: {} });

      try {
        await unwrap(response);
      } catch (err) {
        expect(err).toBeInstanceOf(ApiError);
        expect((err as ApiError).message.length).toBe(200);
      }
    });

    it('handles malformed JSON with JSON Content-Type as parse error', async () => {
      server.use(
        http.get('/api/test', () => {
          return new HttpResponse('<html>Not JSON</html>', {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        })
      );

      // openapi-fetch will throw a SyntaxError when trying to parse this
      // We catch it in the test, not in the client (it's a real error, not session loss)
      await expect(api.GET('/api/test', {})).rejects.toThrow(SyntaxError);
    });

    it('handles 204 No Content successfully', async () => {
      server.use(
        http.delete('/api/test', () => {
          return new HttpResponse(null, { status: 204 });
        })
      );

      const response = await api.DELETE('/api/test', {});

      const result = await unwrap(response);
      expect(result).toBeUndefined();
    });
  });

  describe('Session loss detection', () => {
    it('fires onSessionLost callback on HTML 200 response to /api/ call', async () => {
      const sessionLostCallback = vi.fn();
      onSessionLost(sessionLostCallback);

      server.use(
        http.get('/api/test', () => {
          return new HttpResponse('<html><body>Sign in</body></html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
          });
        })
      );

      await expect(api.GET('/api/test', {})).rejects.toBeInstanceOf(SessionLostError);

      expect(sessionLostCallback).toHaveBeenCalledOnce();
    });

    it('opaqueredirect: fires the callback once and rejects with SessionLostError', async () => {
      const sessionLostCallback = vi.fn();
      onSessionLost(sessionLostCallback);

      const fetchMock = vi.fn(async () => fakeResponse(null, { status: 200 }, { type: 'opaqueredirect', status: 0 }));
      vi.stubGlobal('fetch', fetchMock);

      await expect(api.GET('/api/test', {})).rejects.toBeInstanceOf(SessionLostError);
      await expect(api.GET('/api/test', {})).rejects.toBeInstanceOf(SessionLostError);

      expect(sessionLostCallback).toHaveBeenCalledOnce();
      // The second call never reached the network (a lost session is final).
      expect(fetchMock).toHaveBeenCalledTimes(1);
      // The forward-auth redirect is only visible with redirect: 'manual'
      const [req, init] = fetchMock.mock.calls[0] as unknown as [Request, RequestInit];
      expect(init.redirect).toBe('manual');
      expect(req.redirect).toBe('manual');
    });

    it('cross-origin final URL: fires the callback once and rejects with SessionLostError', async () => {
      const sessionLostCallback = vi.fn();
      onSessionLost(sessionLostCallback);

      // A JSON 200, so only the final-URL check can catch it
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          fakeResponse(
            '{"ok":true}',
            { status: 200, headers: { 'Content-Type': 'application/json' } },
            { url: 'https://auth.example.com/signin' }
          )
        )
      );

      await expect(api.GET('/api/test', {})).rejects.toBeInstanceOf(SessionLostError);
      expect(sessionLostCallback).toHaveBeenCalledOnce();
    });

    it('same-origin final URL is not session loss', async () => {
      const sessionLostCallback = vi.fn();
      onSessionLost(sessionLostCallback);

      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          fakeResponse(
            '{"ok":true}',
            { status: 200, headers: { 'Content-Type': 'application/json' } },
            { url: `${location.origin}/api/test` }
          )
        )
      );

      const response = await api.GET('/api/test', {});
      expect(await unwrap(response)).toEqual({ ok: true });
      expect(sessionLostCallback).not.toHaveBeenCalled();
    });

    it('with no callback registered, calls location.reload() once and rejects', async () => {
      const reload = vi.fn();
      vi.spyOn(location, 'reload').mockImplementation(reload);

      server.use(
        http.get('/api/test', () => {
          return new HttpResponse('<html>Sign in</html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
          });
        })
      );

      await expect(api.GET('/api/test', {})).rejects.toBeInstanceOf(SessionLostError);
      await expect(api.GET('/api/test', {})).rejects.toBeInstanceOf(SessionLostError);
      expect(reload).toHaveBeenCalledOnce();
    });

    it('fires onSessionLost at most once for parallel failing calls', async () => {
      const sessionLostCallback = vi.fn();
      onSessionLost(sessionLostCallback);

      server.use(
        http.get('/api/test', () => {
          return new HttpResponse('<html>Sign in</html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
          });
        })
      );

      // Fire 5 parallel requests; every one rejects with SessionLostError
      const results = await Promise.allSettled(Array.from({ length: 5 }, () => api.GET('/api/test', {})));
      for (const r of results) {
        expect(r.status).toBe('rejected');
        expect((r as PromiseRejectedResult).reason).toBeInstanceOf(SessionLostError);
      }

      // Should only fire once
      expect(sessionLostCallback).toHaveBeenCalledOnce();
    });

    it('does not fire session loss for text/plain 4xx', async () => {
      const sessionLostCallback = vi.fn();
      onSessionLost(sessionLostCallback);

      server.use(
        http.post('/api/test', () => {
          return new HttpResponse('error', {
            status: 400,
            headers: { 'Content-Type': 'text/plain' },
          });
        })
      );

      await api.POST('/api/test', { body: {} });

      expect(sessionLostCallback).not.toHaveBeenCalled();
    });

    it('does not fire session loss for non-/api/ HTML 200', async () => {
      const sessionLostCallback = vi.fn();
      onSessionLost(sessionLostCallback);

      server.use(
        http.get('/other/test', () => {
          return new HttpResponse('<html>Content</html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
          });
        })
      );

      // openapi-fetch will try to parse HTML as JSON and throw
      // This is a real error, not session loss
      await expect(api.GET('/other/test' as any, {})).rejects.toThrow(SyntaxError);

      expect(sessionLostCallback).not.toHaveBeenCalled();
    });
  });

  // I3 (final review): an HTML answer to an /api/ call is never shown as
  // text. Only 401 and oauth2-proxy's sign-in answer (its 302, its 200 page)
  // are a lost session: an HTML 4xx is the server's own refusal or error.
  describe('HTML 4xx answers are refusals, not a lost session', () => {
    it.each([
      [
        403,
        'group-gate\'s "needs a stronger sign-in" page',
        '<!doctype html><html><body><h1>people.example.com needs a stronger sign-in</h1></body></html>',
      ],
      [403, 'group-gate\'s "ended" page', '<!doctype html><html><body><h1>This session has ended</h1></body></html>'],
      [
        404,
        "the Next export's 404 page",
        '<!DOCTYPE html><html><head><title>404</title></head><body>Not found</body></html>',
      ],
    ])('a %i text/html answer (%s): refused, no reload, later calls still sent', async (status, _label, body) => {
      const reload = vi.fn();
      vi.spyOn(location, 'reload').mockImplementation(reload);
      const sessionLostCallback = vi.fn();
      onSessionLost(sessionLostCallback);
      server.use(
        http.get(
          '/api/test',
          () => new HttpResponse(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
        ),
        http.post(
          '/api/test',
          () => new HttpResponse(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
        ),
        http.get('/api/me/signin', () => HttpResponse.json({ ok: true }))
      );

      // Fail-closed: a refusal, never success, never the page's HTML as text.
      const got = await api.GET('/api/test', {});
      const err = await unwrap(got).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect(err).not.toBeInstanceOf(SessionLostError);
      expect((err as ApiError).status).toBe(status);
      expect((err as ApiError).message).toBe(`Request failed (HTTP ${status})`);
      const posted = await api.POST('/api/test', { body: {} });
      await expect(unwrap(posted)).rejects.toThrow(`Request failed (HTTP ${status})`);

      // The page goes on: another call is sent and answers.
      const other = await api.GET('/api/me/signin' as any, {});
      expect(await unwrap(other)).toEqual({ ok: true });
      expect(sessionIsLost()).toBe(false);
      expect(reload).not.toHaveBeenCalled();
      expect(sessionLostCallback).not.toHaveBeenCalled();
    });

    it.each(['application/json', 'text/plain', 'TEXT/HTML'])(
      'a 403 %s answer is a refusal, not a lost session',
      async (type) => {
        const sessionLostCallback = vi.fn();
        onSessionLost(sessionLostCallback);
        const body = type === 'application/json' ? '{"error":"not allowed"}' : 'not allowed';
        server.use(
          http.get('/api/test', () => new HttpResponse(body, { status: 403, headers: { 'Content-Type': type } }))
        );
        const got = await api.GET('/api/test', {});
        const err = await unwrap(got).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(ApiError);
        expect(err).not.toBeInstanceOf(SessionLostError);
        expect((err as ApiError).status).toBe(403);
        expect(sessionLostCallback).not.toHaveBeenCalled();
      }
    );

    it('a 403 text/html on /vpn/api/ is a refusal too', async () => {
      const sessionLostCallback = vi.fn();
      onSessionLost(sessionLostCallback);
      server.use(
        http.get(
          '/vpn/api/devices',
          () => new HttpResponse('<html>needs a stronger sign-in</html>', { status: 403, headers: { 'Content-Type': 'text/html' } })
        )
      );
      const got = await api.GET('/vpn/api/devices' as any, {});
      await expect(unwrap(got)).rejects.toThrow('Request failed (HTTP 403)');
      expect(sessionLostCallback).not.toHaveBeenCalled();
    });

    it('a 401 text/html answer is still a lost session', async () => {
      const sessionLostCallback = vi.fn();
      onSessionLost(sessionLostCallback);
      server.use(
        http.get(
          '/api/test',
          () => new HttpResponse('<html>Sign in</html>', { status: 401, headers: { 'Content-Type': 'text/html' } })
        )
      );
      await expect(api.GET('/api/test', {})).rejects.toBeInstanceOf(SessionLostError);
      expect(sessionLostCallback).toHaveBeenCalledOnce();
    });

    it('an HTML error answer outside /api/ is not a lost session', async () => {
      const sessionLostCallback = vi.fn();
      onSessionLost(sessionLostCallback);
      server.use(
        http.get(
          '/other/test',
          () => new HttpResponse('<html>nope</html>', { status: 404, headers: { 'Content-Type': 'text/html' } })
        )
      );
      const response = await api.GET('/other/test' as any, {});
      await expect(unwrap(response)).rejects.toThrow('Request failed (HTTP 404)');
      expect(sessionLostCallback).not.toHaveBeenCalled();
    });
  });

  describe('HTML 5xx is unavailable, not session lost', () => {
    it('HTML 502 is unavailable, not signed out', async () => {
      const sessionLostCallback = vi.fn();
      onSessionLost(sessionLostCallback);

      server.use(
        http.get('/api/test', () => {
          return new HttpResponse('<html><body>Bad gateway</body></html>', {
            status: 502,
            headers: { 'Content-Type': 'text/html' },
          });
        })
      );

      await expect(api.GET('/api/test', {})).rejects.toThrow(ApiError);

      try {
        await api.GET('/api/test', {});
      } catch (err) {
        expect(err).toBeInstanceOf(ApiError);
        expect((err as ApiError).status).toBe(502);
        expect((err as ApiError).kind).toBe('unavailable');
        expect((err as ApiError).message).toBe("The Hub isn't answering right now (HTTP 502). Try again in a moment.");
      }

      expect(sessionLostCallback).not.toHaveBeenCalled();
    });

    it.each([500, 501, 503, 504, 599])('HTML %i is unavailable', async (status) => {
      const sessionLostCallback = vi.fn();
      onSessionLost(sessionLostCallback);

      server.use(
        http.get('/api/test', () => {
          return new HttpResponse('<html>error</html>', {
            status,
            headers: { 'Content-Type': 'text/html' },
          });
        })
      );

      try {
        await api.GET('/api/test', {});
      } catch (err) {
        expect(err).toBeInstanceOf(ApiError);
        expect((err as ApiError).status).toBe(status);
        expect((err as ApiError).kind).toBe('unavailable');
        expect((err as ApiError).message).toBe(
          `The Hub isn't answering right now (HTTP ${status}). Try again in a moment.`
        );
      }

      expect(sessionLostCallback).not.toHaveBeenCalled();
    });

    it('HTML 403 is a refusal, not unavailable and not session lost', async () => {
      const sessionLostCallback = vi.fn();
      onSessionLost(sessionLostCallback);

      server.use(
        http.get('/api/test', () => {
          return new HttpResponse('<html>ended</html>', {
            status: 403,
            headers: { 'Content-Type': 'text/html' },
          });
        })
      );

      const err = await unwrap(await api.GET('/api/test', {})).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).kind).not.toBe('unavailable');
      expect(sessionLostCallback).not.toHaveBeenCalled();
    });
  });

  // M2 (final review): a lost session never reloads without end.
  describe('Reload loop guard', () => {
    const html = () =>
      server.use(
        http.get(
          '/api/test',
          () => new HttpResponse('<html>Sign in</html>', { status: 200, headers: { 'Content-Type': 'text/html' } })
        )
      );

    it('a second loss within 10 s of the last reload is a ReloadRefusedError, not another reload', async () => {
      const reload = vi.fn();
      vi.spyOn(location, 'reload').mockImplementation(reload);
      html();
      await expect(api.GET('/api/test', {})).rejects.toBeInstanceOf(SessionLostError);
      expect(reload).toHaveBeenCalledOnce();
      expect(Number(sessionStorage.getItem('pc-session-lost-reload'))).toBeGreaterThan(0);

      // The page "reloaded": a fresh module, the same tab's sessionStorage.
      vi.resetModules();
      const fresh = await import('./client');
      const err = await fresh.api.GET('/api/test', {}).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(fresh.ReloadRefusedError);
      expect(err).toBeInstanceOf(fresh.SessionLostError);
      expect((err as Error).message).toContain('reloading didn');
      expect(fresh.isReloading(err)).toBe(false);
      expect(reload).toHaveBeenCalledOnce();
    });

    it('a refusal is final for the page: no reload after the 10 s window either', async () => {
      const reload = vi.fn();
      vi.spyOn(location, 'reload').mockImplementation(reload);
      sessionStorage.setItem('pc-session-lost-reload', String(Date.now()));
      vi.resetModules();
      const fresh = await import('./client');
      html();
      await expect(fresh.api.GET('/api/test', {})).rejects.toBeInstanceOf(fresh.ReloadRefusedError);
      sessionStorage.setItem('pc-session-lost-reload', String(Date.now() - 11_000));
      await expect(fresh.api.GET('/api/test', {})).rejects.toBeInstanceOf(fresh.ReloadRefusedError);
      expect(reload).not.toHaveBeenCalled();
    });

    it('a loss more than 10 s after the last reload reloads again', async () => {
      const reload = vi.fn();
      vi.spyOn(location, 'reload').mockImplementation(reload);
      sessionStorage.setItem('pc-session-lost-reload', String(Date.now() - 11_000));
      html();
      await expect(api.GET('/api/test', {})).rejects.toBeInstanceOf(SessionLostError);
      expect(reload).toHaveBeenCalledOnce();
    });

    it('a registered callback is always called (the guard is for the reload only)', async () => {
      sessionStorage.setItem('pc-session-lost-reload', String(Date.now()));
      const cb = vi.fn();
      onSessionLost(cb);
      html();
      await expect(api.GET('/api/test', {})).rejects.toBeInstanceOf(SessionLostError);
      expect(cb).toHaveBeenCalledOnce();
    });
  });

  // 2026-12-28: after the first lost-session answer the old page's pollers
  // kept calling; each 302 overwrote oauth2-proxy's single CSRF/PKCE cookie
  // and the sign-in callback failed. A lost session is final for the page.
  describe('A lost session stops every later call', () => {
    const opaque = () => fakeResponse(null, { status: 200 }, { type: 'opaqueredirect', status: 0 });

    it('rejects later calls (typed and requestResult, reads and writes) before the network', async () => {
      const cb = vi.fn();
      onSessionLost(cb);
      const fetchMock = vi.fn(async () => opaque());
      vi.stubGlobal('fetch', fetchMock);
      const fresh = await import('./client');

      await expect(api.GET('/api/test', {})).rejects.toBeInstanceOf(SessionLostError);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      await expect(api.GET('/api/other', {})).rejects.toBeInstanceOf(SessionLostError);
      await expect(api.POST('/api/test', { body: {} })).rejects.toBeInstanceOf(SessionLostError);
      await expect(fresh.requestResult('/api/ops/x')).rejects.toBeInstanceOf(SessionLostError);
      await expect(fresh.requestJSON('/api/ops/x', { method: 'POST', body: {} })).rejects.toBeInstanceOf(
        SessionLostError
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(cb).toHaveBeenCalledOnce();
      expect(fresh.sessionIsLost()).toBe(true);
    });

    it('a login redirect seen as a cross-origin final URL also stops later calls', async () => {
      onSessionLost(vi.fn());
      const fetchMock = vi.fn(async () =>
        fakeResponse(
          '{}',
          { status: 200, headers: { 'Content-Type': 'application/json' } },
          { url: 'https://auth.example.com/realms/x/protocol/openid-connect/auth' }
        )
      );
      vi.stubGlobal('fetch', fetchMock);
      await expect(api.GET('/api/test', {})).rejects.toBeInstanceOf(SessionLostError);
      await expect(api.GET('/api/test', {})).rejects.toBeInstanceOf(SessionLostError);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    // Core may set OAUTH2_PROXY_API_ROUTES for /api/: forward-auth then
    // answers an unauthenticated API call 401, not a 302 (and the Hub's own
    // 401 is only "no signed-in user"). Either way: the session is lost.
    it.each([
      ['a JSON 401', () => new Response('{"error":"unauthorized"}', { status: 401, headers: { 'Content-Type': 'application/json' } })],
      ['a text 401', () => new Response('Unauthorized', { status: 401, headers: { 'Content-Type': 'text/plain' } })],
      ['an empty 401', () => new Response(null, { status: 401 })],
    ])('%s from /api/ is a lost session: later calls never reach the network, navigate once', async (_name, answer) => {
      const cb = vi.fn();
      onSessionLost(cb);
      const fetchMock = vi.fn(async () => answer());
      vi.stubGlobal('fetch', fetchMock);
      const fresh = await import('./client');
      await expect(api.GET('/api/test', {})).rejects.toBeInstanceOf(SessionLostError);
      await expect(api.GET('/api/test', {})).rejects.toBeInstanceOf(SessionLostError);
      await expect(fresh.requestJSON('/vpn/api/devices')).rejects.toBeInstanceOf(SessionLostError);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(cb).toHaveBeenCalledOnce();
      expect(fresh.sessionIsLost()).toBe(true);
    });

    it('a 401 from the VPN page API is a lost session too', async () => {
      const cb = vi.fn();
      onSessionLost(cb);
      vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 401 })));
      await expect(api.GET('/vpn/api/session', {})).rejects.toBeInstanceOf(SessionLostError);
      expect(cb).toHaveBeenCalledOnce();
    });

    it('a 401 outside /api/ is not a lost session', async () => {
      const cb = vi.fn();
      onSessionLost(cb);
      vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401, headers: { 'Content-Type': 'application/json' } })));
      const r = await api.GET('/other/x' as any, {});
      expect(r.response.status).toBe(401);
      expect(cb).not.toHaveBeenCalled();
    });

    it('a 403 from /api/ (a refusal, a fresh sign-in needed) stays an ApiError', async () => {
      const cb = vi.fn();
      onSessionLost(cb);
      vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"not allowed"}', { status: 403, headers: { 'Content-Type': 'application/json' } })));
      await expect(unwrap(await api.GET('/api/test', {}))).rejects.toBeInstanceOf(ApiError);
      expect(cb).not.toHaveBeenCalled();
    });

    it('aborts calls still in flight and settles them as SessionLostError before navigating', async () => {
      const order: string[] = [];
      onSessionLost(() => order.push('navigate'));
      let pendingSignal: AbortSignal | undefined;
      const fetchMock = vi.fn((req: Request, init?: RequestInit) => {
        if (new URL(req.url).pathname === '/api/slow') {
          pendingSignal = init?.signal ?? undefined;
          return new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener('abort', () => {
              order.push('aborted');
              reject(new DOMException('aborted', 'AbortError'));
            });
          });
        }
        return Promise.resolve(opaque());
      });
      vi.stubGlobal('fetch', fetchMock);

      const slow = api.GET('/api/slow' as any, {});
      await Promise.resolve();
      await expect(api.GET('/api/test', {})).rejects.toBeInstanceOf(SessionLostError);
      await expect(slow).rejects.toBeInstanceOf(SessionLostError);
      expect(pendingSignal?.aborted).toBe(true);
      // In-flight calls are stopped first, then the page navigates once.
      expect(order).toEqual(['aborted', 'navigate']);
    });

    it('a write in flight is not aborted: it finishes and its answer is delivered', async () => {
      let navigated = 0;
      onSessionLost(() => (navigated += 1));
      let writeSignal: AbortSignal | undefined;
      let finishWrite!: (r: Response) => void;
      vi.stubGlobal(
        'fetch',
        vi.fn((req: Request, init?: RequestInit) => {
          if (req.method === 'POST') {
            writeSignal = init?.signal ?? undefined;
            return new Promise<Response>((r) => (finishWrite = r));
          }
          return Promise.resolve(opaque());
        })
      );
      const write = api.POST('/api/write' as any, { body: { a: 1 } });
      await Promise.resolve();
      await expect(api.GET('/api/test', {})).rejects.toBeInstanceOf(SessionLostError);
      expect(writeSignal?.aborted).toBe(false);
      expect(navigated).toBe(0); // it waits for the write
      finishWrite(
        new Response('{"op_id":"op1"}', { status: 202, headers: { 'Content-Type': 'application/json' } })
      );
      const r = await write;
      expect(r.response.status).toBe(202);
      // The page navigates once the write has its answer, not before.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(navigated).toBe(1);
      expect(r.data).toEqual({ op_id: 'op1' });
      // A new write after the loss still never reaches the network.
      await expect(api.POST('/api/write' as any, { body: {} })).rejects.toBeInstanceOf(SessionLostError);
    });

    it('a write that never answers delays the navigation 10 s at most', async () => {
      let navigated = 0;
      onSessionLost(() => (navigated += 1));
      vi.stubGlobal(
        'fetch',
        vi.fn((req: Request) => (req.method === 'POST' ? new Promise<Response>(() => {}) : Promise.resolve(opaque())))
      );
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        void api.POST('/api/write' as any, { body: {} }).catch(() => {});
        await Promise.resolve();
        await expect(api.GET('/api/test', {})).rejects.toBeInstanceOf(SessionLostError);
        await vi.advanceTimersByTimeAsync(9_000);
        expect(navigated).toBe(0);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(navigated).toBe(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it('a caller abort still aborts the request', async () => {
      const fetchMock = vi.fn(
        (_req: Request, init?: RequestInit) =>
          new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
          })
      );
      vi.stubGlobal('fetch', fetchMock);
      const ac = new AbortController();
      const p = api.GET('/api/test', { signal: ac.signal });
      await Promise.resolve();
      ac.abort();
      await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    });

    it('tells subscribers once, when the session is lost', async () => {
      const fresh = await import('./client');
      const listener = vi.fn();
      const off = fresh.subscribeSessionLost(listener);
      onSessionLost(vi.fn());
      vi.stubGlobal('fetch', vi.fn(async () => opaque()));
      await expect(api.GET('/api/test', {})).rejects.toBeInstanceOf(SessionLostError);
      await expect(api.GET('/api/test', {})).rejects.toBeInstanceOf(SessionLostError);
      expect(listener).toHaveBeenCalledOnce();
      off();
    });

    it('a refused reload is final too: later calls reject with ReloadRefusedError without the network', async () => {
      vi.spyOn(location, 'reload').mockImplementation(() => {});
      sessionStorage.setItem('pc-session-lost-reload', String(Date.now()));
      vi.resetModules();
      const fresh = await import('./client');
      const fetchMock = vi.fn(async () => opaque());
      vi.stubGlobal('fetch', fetchMock);
      await expect(fresh.api.GET('/api/test', {})).rejects.toBeInstanceOf(fresh.ReloadRefusedError);
      await expect(fresh.api.GET('/api/test', {})).rejects.toBeInstanceOf(fresh.ReloadRefusedError);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  // 2026-12-28: a tab back after a long hide refetched 6 queries at once;
  // their expired access token made 3 parallel oauth2-proxy refreshes and
  // its session lock cleared the session. One probe goes first.
  describe('Tab return after a long hide', () => {
    let visibility: DocumentVisibilityState = 'visible';
    let now = 1_000_000;
    let stopProbe: (() => void) | undefined;

    function setVisibility(v: DocumentVisibilityState) {
      visibility = v;
      document.dispatchEvent(new Event('visibilitychange'));
    }

    beforeEach(async () => {
      visibility = 'visible';
      now = 1_000_000;
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
      vi.spyOn(Date, 'now').mockImplementation(() => now);
    });

    afterEach(() => {
      stopProbe?.();
      stopProbe = undefined;
      Reflect.deleteProperty(document, 'visibilityState');
    });

    function json(body: unknown) {
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    it('holds every call until one probe of the session path has answered', async () => {
      const fresh = await import('./client');
      stopProbe = fresh.serializeTabReturn('/api/session');
      let releaseProbe!: (r: Response) => void;
      const paths: string[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn((req: Request) => {
          const p = new URL(req.url).pathname;
          paths.push(p);
          if (p === '/api/session') return new Promise<Response>((r) => (releaseProbe = r));
          return Promise.resolve(json({ ok: p }));
        })
      );

      setVisibility('hidden');
      now += 61_000;
      setVisibility('visible');

      const calls = [api.GET('/api/a' as any, {}), api.GET('/api/b' as any, {}), fresh.requestJSON('/api/c')];
      await new Promise((r) => setTimeout(r, 0));
      expect(paths).toEqual(['/api/session']);

      releaseProbe(json({ user: 'u' }));
      const results = await Promise.all(calls);
      expect(paths.slice(1).sort()).toEqual(['/api/a', '/api/b', '/api/c']);
      expect((results[0] as { data: unknown }).data).toEqual({ ok: '/api/a' });
      expect(results[2]).toEqual({ ok: '/api/c' });
    });

    it('a short hide (60 s or less) sends no probe', async () => {
      const fresh = await import('./client');
      stopProbe = fresh.serializeTabReturn('/api/session');
      const paths: string[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (req: Request) => {
          paths.push(new URL(req.url).pathname);
          return json({});
        })
      );
      setVisibility('hidden');
      now += 60_000;
      setVisibility('visible');
      await api.GET('/api/a' as any, {});
      expect(paths).toEqual(['/api/a']);
    });

    it('the probe runs even when a call comes before the visibility listener', async () => {
      const fresh = await import('./client');
      stopProbe = fresh.serializeTabReturn('/vpn/api/session');
      const paths: string[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (req: Request) => {
          paths.push(new URL(req.url).pathname);
          return json({});
        })
      );
      setVisibility('hidden');
      now += 120_000;
      visibility = 'visible'; // no event yet
      await api.GET('/vpn/api/devices' as any, {});
      expect(paths).toEqual(['/vpn/api/session', '/vpn/api/devices']);
      // Once only: the next call goes straight out.
      await api.GET('/vpn/api/devices' as any, {});
      expect(paths).toEqual(['/vpn/api/session', '/vpn/api/devices', '/vpn/api/devices']);
    });

    it('a probe that finds the session lost rejects the held calls without the network', async () => {
      const fresh = await import('./client');
      const cb = vi.fn();
      onSessionLost(cb);
      stopProbe = fresh.serializeTabReturn('/api/session');
      const paths: string[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (req: Request) => {
          paths.push(new URL(req.url).pathname);
          return fakeResponse(null, { status: 200 }, { type: 'opaqueredirect', status: 0 });
        })
      );
      setVisibility('hidden');
      now += 61_000;
      setVisibility('visible');
      const results = await Promise.allSettled([api.GET('/api/a' as any, {}), api.GET('/api/b' as any, {})]);
      for (const r of results) expect((r as PromiseRejectedResult).reason).toBeInstanceOf(SessionLostError);
      expect(paths).toEqual(['/api/session']);
      expect(cb).toHaveBeenCalledOnce();
    });

    it('a probe that fails for another reason releases the held calls', async () => {
      const fresh = await import('./client');
      stopProbe = fresh.serializeTabReturn('/api/session');
      const paths: string[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (req: Request) => {
          const p = new URL(req.url).pathname;
          paths.push(p);
          if (p === '/api/session') throw new TypeError('Failed to fetch');
          return json({});
        })
      );
      setVisibility('hidden');
      now += 61_000;
      setVisibility('visible');
      await api.GET('/api/a' as any, {});
      expect(paths).toEqual(['/api/session', '/api/a']);
    });

    it('a probe that never answers holds the calls for 15 s at most', async () => {
      const fresh = await import('./client');
      stopProbe = fresh.serializeTabReturn('/api/session');
      const paths: string[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn((req: Request) => {
          const p = new URL(req.url).pathname;
          paths.push(p);
          if (p === '/api/session') return new Promise<Response>(() => {});
          return Promise.resolve(json({}));
        })
      );
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        setVisibility('hidden');
        now += 61_000;
        setVisibility('visible');
        const call = api.GET('/api/a' as any, {});
        await vi.advanceTimersByTimeAsync(14_000);
        expect(paths).toEqual(['/api/session']);
        await vi.advanceTimersByTimeAsync(1_000);
        await call;
        expect(paths).toEqual(['/api/session', '/api/a']);
      } finally {
        vi.useRealTimers();
      }
    });

    it('without serializeTabReturn nothing is held', async () => {
      const paths: string[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (req: Request) => {
          paths.push(new URL(req.url).pathname);
          return json({});
        })
      );
      setVisibility('hidden');
      now += 61_000;
      setVisibility('visible');
      await api.GET('/api/a' as any, {});
      expect(paths).toEqual(['/api/a']);
    });
  });

  describe('Error messages from non-JSON answers', () => {
    it('uses a text/plain body (with a charset) as the message, capped at 200 characters', async () => {
      server.use(
        http.post(
          '/api/test',
          () =>
            new HttpResponse('x'.repeat(300), { status: 409, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
        )
      );
      const response = await api.POST('/api/test', { body: {} });
      const err = await unwrap(response).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect((err as Client.ApiError).message).toBe('x'.repeat(200));
      expect((err as Client.ApiError).status).toBe(409);
    });

    it.each([
      ['application/xml', '<error><secret>raw</secret></error>'],
      ['application/octet-stream', 'raw bytes'],
      ['text/csv', 'a,b,c'],
      ['', 'no content type'],
    ])('gives a generic message with the status for %s', async (contentType, body) => {
      server.use(
        http.post('/api/test', () => {
          const r = new HttpResponse(body, { status: 500 });
          if (contentType) r.headers.set('Content-Type', contentType);
          else r.headers.delete('Content-Type');
          return r;
        })
      );
      const onLost = vi.fn();
      onSessionLost(onLost);
      const response = await api.POST('/api/test', { body: {} });
      const err = await unwrap(response).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect((err as Client.ApiError).message).toBe('Request failed (HTTP 500)');
      expect((err as Client.ApiError).status).toBe(500);
      expect(onLost).not.toHaveBeenCalled();
    });

    it('gives a generic message for an empty text/plain body', async () => {
      server.use(
        http.post(
          '/api/test',
          () => new HttpResponse('   ', { status: 503, headers: { 'Content-Type': 'text/plain' } })
        )
      );
      const response = await api.POST('/api/test', { body: {} });
      await expect(unwrap(response)).rejects.toThrow('Request failed (HTTP 503)');
    });
  });

  describe('Secret protection', () => {
    it('never logs request or response bodies to console', async () => {
      const consoleSpies = {
        log: vi.spyOn(console, 'log'),
        error: vi.spyOn(console, 'error'),
        warn: vi.spyOn(console, 'warn'),
        info: vi.spyOn(console, 'info'),
        debug: vi.spyOn(console, 'debug'),
      };

      server.use(
        http.post('/api/test', () => {
          return HttpResponse.json({ secret: 'this-is-a-secret-token-12345' });
        })
      );

      await api.POST('/api/test', {
        body: { password: 'secret-password-456' },
      });

      // Verify no console method was called
      Object.values(consoleSpies).forEach((spy) => {
        expect(spy).not.toHaveBeenCalled();
      });

      // Clean up
      Object.values(consoleSpies).forEach((spy) => spy.mockRestore());
    });

    it('never logs errors with secrets', async () => {
      const consoleSpies = {
        log: vi.spyOn(console, 'log'),
        error: vi.spyOn(console, 'error'),
        warn: vi.spyOn(console, 'warn'),
        info: vi.spyOn(console, 'info'),
        debug: vi.spyOn(console, 'debug'),
      };

      server.use(
        http.post('/api/test', () => {
          return new HttpResponse('Secret error: api_key_abc123', {
            status: 500,
            headers: { 'Content-Type': 'text/plain' },
          });
        })
      );

      const response = await api.POST('/api/test', { body: {} });

      try {
        await unwrap(response);
      } catch {
        // Expected to throw
      }

      // Verify no console method was called
      Object.values(consoleSpies).forEach((spy) => {
        expect(spy).not.toHaveBeenCalled();
      });

      // Clean up
      Object.values(consoleSpies).forEach((spy) => spy.mockRestore());
    });
  });

  describe('X-Portcullis-Error-Kind header', () => {
    it('text/plain error with a kind header', async () => {
      server.use(
        http.post(
          '/api/test',
          () =>
            new HttpResponse('a fresh sign-in is required', {
              status: 403,
              headers: {
                'Content-Type': 'text/plain',
                'X-Portcullis-Error-Kind': 'fresh_auth_required',
              },
            })
        )
      );
      const response = await api.POST('/api/test', { body: {} });
      const err = await unwrap(response).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect((err as Client.ApiError).kind).toBe('fresh_auth_required');
      expect((err as Client.ApiError).message).toBe('a fresh sign-in is required');
      expect((err as Client.ApiError).status).toBe(403);
    });

    it('ignores invalid kind header value', async () => {
      server.use(
        http.post(
          '/api/test',
          () =>
            new HttpResponse('error', {
              status: 403,
              headers: {
                'Content-Type': 'text/plain',
                'X-Portcullis-Error-Kind': 'a b<c',
              },
            })
        )
      );
      const response = await api.POST('/api/test', { body: {} });
      const err = await unwrap(response).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect((err as Client.ApiError).kind).toBeUndefined();
      expect((err as Client.ApiError).message).toBe('error');
    });

    it('JSON error preserves error_kind from body', async () => {
      server.use(
        http.post('/api/test', () =>
          HttpResponse.json(
            { error: 'something went wrong', error_kind: 'json_kind' },
            {
              status: 400,
              headers: {
                'X-Portcullis-Error-Kind': 'header_kind',
              },
            }
          )
        )
      );
      const response = await api.POST('/api/test', { body: {} });
      const err = await unwrap(response).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      // JSON answers use error_kind from the body, not the header
      expect((err as Client.ApiError).kind).toBe('json_kind');
    });

    it('JSON error without error_kind takes the header kind', async () => {
      server.use(
        http.post('/api/test', () =>
          HttpResponse.json(
            { error: 'in use', field: 'server', code: 'in_use' },
            { status: 409, headers: { 'X-Portcullis-Error-Kind': 'in_use' } }
          )
        )
      );
      const err = (await unwrap(await api.POST('/api/test', { body: {} })).catch((e: unknown) => e)) as Client.ApiError;
      expect(err.kind).toBe('in_use');
      expect(err.code).toBe('in_use');
    });
  });

  describe('X-Portcullis-Error-Code header', () => {
    it('code from the header on text answers', async () => {
      const answer = (code: string) =>
        server.use(
          http.post(
            '/api/test',
            () =>
              new HttpResponse("administrators can't be signed in as", {
                status: 409,
                headers: { 'Content-Type': 'text/plain', 'X-Portcullis-Error-Code': code },
              })
          )
        );
      answer('target_admin');
      let err = (await unwrap(await api.POST('/api/test', { body: {} })).catch((e: unknown) => e)) as Client.ApiError;
      expect(err).toBeInstanceOf(ApiError);
      expect(err.code).toBe('target_admin');
      expect(err.message).toBe("administrators can't be signed in as");
      for (const bad of ['a b', 'Target', 'x'.repeat(33), '<b>']) {
        answer(bad);
        err = (await unwrap(await api.POST('/api/test', { body: {} })).catch((e: unknown) => e)) as Client.ApiError;
        expect(err.code).toBeUndefined();
      }
      // A JSON body's own code comes first.
      server.use(
        http.post('/api/test', () =>
          HttpResponse.json(
            { error: 'x', field: 'f', code: 'body_code' },
            { status: 409, headers: { 'X-Portcullis-Error-Code': 'header_code' } }
          )
        )
      );
      err = (await unwrap(await api.POST('/api/test', { body: {} })).catch((e: unknown) => e)) as Client.ApiError;
      expect(err.code).toBe('body_code');
    });
  });

  describe('X-Portcullis-Error-By header', () => {
    const answer = async (by: string, json = false): Promise<Client.ApiError> => {
      server.use(
        http.delete('/api/test', () =>
          json
            ? HttpResponse.json(
                { error: 'in use' },
                { status: 409, headers: { 'X-Portcullis-Error-Kind': 'in_use', 'X-Portcullis-Error-By': by } }
              )
            : new HttpResponse('in use', {
                status: 409,
                headers: {
                  'Content-Type': 'text/plain',
                  'X-Portcullis-Error-Kind': 'in_use',
                  'X-Portcullis-Error-By': by,
                },
              })
        )
      );
      return (await unwrap(await api.DELETE('/api/test' as never, {} as never)).catch(
        (e: unknown) => e
      )) as Client.ApiError;
    };

    it('by refs from the header, filtered and capped', async () => {
      let err = await answer('instance:a,bad ref,instance:<b>');
      expect(err).toBeInstanceOf(ApiError);
      expect(err.kind).toBe('in_use');
      expect(err.by).toEqual([{ kind: 'instance', id: 'a' }]);

      const many = Array.from({ length: 25 }, (_, i) => `instance:app-${i}`).join(',');
      err = await answer(many);
      expect(err.by).toHaveLength(20);
      expect(err.by?.[19]).toEqual({ kind: 'instance', id: 'app-19' });

      // Valid refs only: 1600 characters are read, 2000 dropped whole.
      const long = Array.from({ length: 120 }, (_, i) => `instance:a${String(i).padStart(8, '0')}`).join(',');
      err = await answer(long.slice(0, 1600));
      expect(err.by).toHaveLength(20);
      err = await answer(long.slice(0, 2000));
      expect(err.by).toBeUndefined();
    });

    it('JSON answers carry by too', async () => {
      const err = await answer('core_page:hub,instance:jellyfin', true);
      expect(err.by).toEqual([
        { kind: 'core_page', id: 'hub' },
        { kind: 'instance', id: 'jellyfin' },
      ]);
    });

    it('no header, or none valid: by is undefined', async () => {
      server.use(
        http.delete(
          '/api/test',
          () => new HttpResponse('nope', { status: 409, headers: { 'Content-Type': 'text/plain' } })
        )
      );
      let err = (await unwrap(await api.DELETE('/api/test' as never, {} as never)).catch(
        (e: unknown) => e
      )) as Client.ApiError;
      expect(err.by).toBeUndefined();
      err = await answer('a b:c,instance:');
      expect(err.by).toBeUndefined();
    });

    it('isValidRef: the same pattern for refs built elsewhere', async () => {
      const { isValidRef } = await import('./client');
      expect(isValidRef({ kind: 'instance', id: 'nextcloud' })).toBe(true);
      expect(isValidRef({ kind: 'core_page', id: 'hub.v2_x-1' })).toBe(true);
      expect(isValidRef({ kind: 'instance', id: 'x"><img src=x>' })).toBe(false);
      expect(isValidRef({ kind: 'a b', id: 'c' })).toBe(false);
      expect(isValidRef({ kind: 'instance', id: '' })).toBe(false);
      expect(isValidRef({ kind: 'instance', id: 'a'.repeat(65) })).toBe(false);
      expect(isValidRef({ kind: 'instance', id: 7 })).toBe(false);
    });
  });

  it('ruleErrorOf reads column and end; anything else is null', async () => {
    const { ruleErrorOf } = await import('./client');
    const fail = async (status: number, body: unknown, type = 'application/json') => {
      server.use(
        http.post(
          '/api/test',
          () =>
            new HttpResponse(typeof body === 'string' ? body : JSON.stringify(body), {
              status,
              headers: { 'Content-Type': type },
            })
        )
      );
      return unwrap(await api.POST('/api/test' as never, {} as never)).catch((e: unknown) => e);
    };
    let err = await fail(400, { error: 'parse error at column 8: unterminated string', column: 8, end: 12 });
    expect(ruleErrorOf(err)).toEqual({ message: 'parse error at column 8: unterminated string', column: 8, end: 12 });
    // An invalid tree: column and end 0. A missing end reads 0.
    err = await fail(400, { error: 'invalid rule: x', column: 0, end: 0 });
    expect(ruleErrorOf(err)).toEqual({ message: 'invalid rule: x', column: 0, end: 0 });
    err = await fail(400, { error: 'old', column: 3 });
    expect(ruleErrorOf(err)).toEqual({ message: 'old', column: 3, end: 0 });
    // No numeric column: not a rule error.
    expect(ruleErrorOf(await fail(400, { error: 'x', column: '8', end: 12 }))).toBeNull();
    expect(ruleErrorOf(await fail(400, { error: 'x' }))).toBeNull();
    expect(ruleErrorOf(await fail(400, 'a rule (text) or expr is required', 'text/plain'))).toBeNull();
    expect(ruleErrorOf(new Error('x'))).toBeNull();
    expect(ruleErrorOf(null)).toBeNull();
    expect(ruleErrorOf({ column: 3, message: 'not an ApiError' })).toBeNull();
  });
});
