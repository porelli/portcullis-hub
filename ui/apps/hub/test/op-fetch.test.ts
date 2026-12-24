/**
 * The op-record reads and Stop go through the API client's session
 * detection and error mapping (requestJSON / requestResult): a lost
 * session is SessionLostError, every other failure an ApiError whose
 * message is never a raw body.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { renderHook, waitFor, cleanup } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { ApiError, SessionLostError, onSessionLost, type OpRecord } from '@portcullis/api';
import { json, mockApi, newQueryClient } from '../../../packages/ui/test/session-fixture';
import { fetchOpRecord, useStopOp } from '../lib/updates/queries';

const OP_ID = '0123456789abcdef';
const OP_PATH = 'GET /api/instances/app1/op';
const STOP_PATH = 'POST /api/instances/app1/op/stop';

const record = (over: Partial<OpRecord> = {}): OpRecord =>
  ({ op: 'update', op_id: OP_ID, at: '2026-12-22T09:00:00Z', ok: false, running: true, steps: [], ...over }) as OpRecord;

function text(body: string, status: number, type: string): Response {
  return new Response(body, { status, headers: { 'Content-Type': type } });
}

/** A Response with read-only fields forced, as a browser produces for a forward-auth redirect. */
function opaqueRedirect(): Response {
  const r = new Response(null, { status: 200 });
  Object.defineProperty(r, 'type', { value: 'opaqueredirect' });
  Object.defineProperty(r, 'status', { value: 0 });
  return r;
}

let lost: ReturnType<typeof vi.fn<() => void>>;
beforeEach(() => {
  lost = vi.fn<() => void>();
  onSessionLost(lost);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stopHook() {
  const client = newQueryClient();
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client }, children);
  return renderHook(() => useStopOp('app1'), { wrapper });
}

async function stopError(): Promise<unknown> {
  const { result } = stopHook();
  return result.current.mutateAsync(OP_ID).then(
    () => new Error('Stop resolved'),
    (e: unknown) => e
  );
}

describe('fetchOpRecord (through the API client)', () => {
  it('reads the record with redirect: manual', async () => {
    const fetchMock = mockApi({ [OP_PATH]: () => json(record()) });
    await expect(fetchOpRecord('app1', OP_ID)).resolves.toMatchObject({ op_id: OP_ID });
    const req = fetchMock.mock.calls[0]![0] as Request;
    expect(new URL(req.url).searchParams.get('op_id')).toBe(OP_ID);
    expect(req.redirect).toBe('manual');
  });

  it('a text/html 5xx is the "isn\'t answering" ApiError, never the page', async () => {
    mockApi({ [OP_PATH]: () => text('<html><body>Bad gateway</body></html>', 502, 'text/html') });
    const err = await fetchOpRecord('app1', OP_ID).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).kind).toBe('unavailable');
    expect((err as ApiError).message).not.toContain('<html>');
    expect(lost).not.toHaveBeenCalled();
  });

  it('a JSON error body gives its error, not the raw JSON', async () => {
    mockApi({ [OP_PATH]: () => json({ error: 'no such operation' }, 404) });
    const err = await fetchOpRecord('app1', OP_ID).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).message).toBe('no such operation');
  });

  it('a JSON literal error body is never the message', async () => {
    mockApi({ [OP_PATH]: () => text('"a literal"', 500, 'application/json') });
    const err = await fetchOpRecord('app1', OP_ID).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).message).not.toContain('literal');
  });

  it('an opaque redirect is a lost session', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => opaqueRedirect()));
    await expect(fetchOpRecord('app1', OP_ID)).rejects.toBeInstanceOf(SessionLostError);
    expect(lost).toHaveBeenCalledOnce();
  });
});

describe('useStopOp (through the API client)', () => {
  it('a 202 record is the stopping record', async () => {
    mockApi({ [STOP_PATH]: () => json(record({ stopping: true } as Partial<OpRecord>), 202) });
    const { result } = stopHook();
    const out = await result.current.mutateAsync(OP_ID);
    expect(out.refused).toBe(false);
    expect(out.record.op_id).toBe(OP_ID);
  });

  it('a 409 with the record is refused, with that record', async () => {
    mockApi({ [STOP_PATH]: () => json(record(), 409) });
    const { result } = stopHook();
    const out = await result.current.mutateAsync(OP_ID);
    expect(out).toEqual({ refused: true, record: record() });
  });

  it('a text/plain 409 is an ApiError with the text, not a SyntaxError', async () => {
    mockApi({ [STOP_PATH]: () => text('not running\n', 409, 'text/plain; charset=utf-8') });
    const err = await stopError();
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(409);
    expect((err as ApiError).message).toBe('not running');
  });

  it('a JSON 409 without op is an ApiError with its error', async () => {
    mockApi({ [STOP_PATH]: () => json({ error: 'it already ended', error_kind: 'ended' }, 409) });
    const err = await stopError();
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).message).toBe('it already ended');
    expect((err as ApiError).kind).toBe('ended');
  });

  it('a JSON 409 without op or error is an ApiError, never the raw body', async () => {
    mockApi({ [STOP_PATH]: () => json({ detail: 'raw' }, 409) });
    const err = await stopError();
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).message).not.toContain('raw');
  });

  it('a text/html 5xx is the "isn\'t answering" ApiError', async () => {
    mockApi({ [STOP_PATH]: () => text('<html>proxy</html>', 503, 'text/html') });
    const err = await stopError();
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).kind).toBe('unavailable');
  });

  it('an opaque redirect is a lost session', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => opaqueRedirect()));
    const err = await stopError();
    expect(err).toBeInstanceOf(SessionLostError);
    expect(lost).toHaveBeenCalledOnce();
  });

  it('sends the op id as JSON', async () => {
    const bodies: unknown[] = [];
    mockApi({
      [STOP_PATH]: async (req) => {
        expect(req.headers.get('content-type')).toBe('application/json');
        bodies.push(await req.json());
        return json(record(), 202);
      },
    });
    const { result } = stopHook();
    await result.current.mutateAsync(OP_ID);
    await waitFor(() => expect(bodies).toEqual([{ op_id: OP_ID }]));
  });
});
