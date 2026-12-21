import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { api, ApiError, unwrap, onSessionLost } from './client';

const server = setupServer();

beforeEach(() => {
  server.listen({ onUnhandledRequest: 'error' });
});

afterEach(() => {
  server.resetHandlers();
  server.close();
});

describe('API client', () => {
  it('sends Content-Type: application/json on POST', async () => {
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

  it('does not set Content-Type on FormData POST', async () => {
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

    // FormData should set multipart/form-data automatically, not application/json
    expect(contentType).toMatch(/^multipart\/form-data/);
  });

  it('unwrap throws ApiError with status and kind from {error, error_kind}', async () => {
    server.use(
      http.post('/api/test', () => {
        return HttpResponse.json(
          { error: 'Platform not found', error_kind: 'no_platform' },
          { status: 409 }
        );
      })
    );

    const response = await api.POST('/api/test', { body: {} });

    expect(() => unwrap(response)).toThrow(ApiError);

    try {
      unwrap(response);
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).status).toBe(409);
      expect((err as ApiError).kind).toBe('no_platform');
      expect((err as ApiError).message).toBe('Platform not found');
    }
  });

  it('calls onSessionLost callback on HTML 200 response to /api/ call', async () => {
    const sessionLostCallback = vi.fn();
    onSessionLost(sessionLostCallback);

    server.use(
      http.get('/api/test', () => {
        return new HttpResponse('<html><body>Sign in</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' }
        });
      })
    );

    await api.GET('/api/test', {});

    expect(sessionLostCallback).toHaveBeenCalled();
  });

  it('never logs secrets to console', async () => {
    const consoleSpies = {
      log: vi.spyOn(console, 'log'),
      error: vi.spyOn(console, 'error'),
      warn: vi.spyOn(console, 'warn'),
      info: vi.spyOn(console, 'info'),
      debug: vi.spyOn(console, 'debug')
    };

    server.use(
      http.post('/api/test', () => {
        return HttpResponse.json({ secret: 'this-is-a-secret-token-12345' });
      })
    );

    await api.POST('/api/test', {
      body: { password: 'secret-password-456' }
    });

    // Verify no console method was called with the secret data
    Object.values(consoleSpies).forEach(spy => {
      expect(spy).not.toHaveBeenCalled();
    });

    // Clean up
    Object.values(consoleSpies).forEach(spy => spy.mockRestore());
  });
});
