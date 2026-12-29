import { describe, it, expect, afterEach } from 'vitest';
import { screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { onSessionLost } from '@portcullis/api';
import { useSession } from './session';
import { useCanWrite } from './session-context';
import { makeSession, mockApi, json, renderWithSession, IMPERSONATING } from '../../test/session-fixture';

function Who() {
  const s = useSession();
  const canWrite = useCanWrite();
  return (
    <p>
      user={s.user} portal={s.portal_name} write={String(canWrite)}
    </p>
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('SessionProvider', () => {
  it('shows a skeleton while loading, then the children with the session', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    mockApi({
      'GET /api/session': async () => {
        await gate;
        return json(makeSession({ user: 'carol', portal_name: 'Home' }));
      },
    });
    renderWithSession(<Who />);
    expect(screen.getByTestId('pc-session-loading')).toBeInTheDocument();
    expect(screen.queryByText(/user=/)).toBeNull();
    await act(async () => release());
    expect(await screen.findByText('user=carol portal=Home write=true')).toBeInTheDocument();
    expect(screen.queryByTestId('pc-session-loading')).toBeNull();
  });

  it('on an error shows a retry state, and Retry fetches again', async () => {
    let calls = 0;
    mockApi({
      'GET /api/session': () => {
        calls += 1;
        return calls === 1 ? json({ error: 'boom' }, 503) : json(makeSession());
      },
    });
    renderWithSession(<Who />);
    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(screen.getByRole('alert')).toHaveTextContent(/couldn.t load your session/i);
    await userEvent.click(retry);
    expect(await screen.findByText(/user=alice/)).toBeInTheDocument();
    expect(calls).toBe(2);
  });

  it('a lost session is not an error state: it keeps the skeleton (the client reloads)', async () => {
    let lost = 0;
    onSessionLost(() => {
      lost += 1;
    });
    mockApi({
      'GET /api/session': () =>
        new Response('<html>sign in</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
    });
    renderWithSession(<Who />);
    await waitFor(() => expect(lost).toBe(1));
    // Let the rejected query settle, then check nothing turned into an error.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.getByTestId('pc-session-loading')).toBeInTheDocument();
  });

  it('a tab back after a hide over 60 s sends one /api/session probe before any other call', async () => {
    let visibility: DocumentVisibilityState = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    let now = 5_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    let releaseProbe!: () => void;
    let sessionReads = 0;
    const paths: string[] = [];
    mockApi({
      'GET /api/session': async () => {
        paths.push('/api/session');
        sessionReads += 1;
        if (sessionReads > 1) await new Promise<void>((r) => (releaseProbe = r));
        return json(makeSession());
      },
      'GET /api/a': () => (paths.push('/api/a'), json({})),
      'GET /api/b': () => (paths.push('/api/b'), json({})),
    });
    renderWithSession(<Who />);
    expect(await screen.findByText(/user=alice/)).toBeInTheDocument();

    const { api } = await import('@portcullis/api');
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    now += 61_000;
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    const calls = Promise.all([api.GET('/api/a' as never), api.GET('/api/b' as never)]);
    await waitFor(() => expect(sessionReads).toBe(2));
    expect(paths).toEqual(['/api/session', '/api/session']);
    releaseProbe();
    await calls;
    expect(paths.slice(2).sort()).toEqual(['/api/a', '/api/b']);
  });

  it('useCanWrite is false while impersonating', async () => {
    mockApi({ 'GET /api/session': () => json(makeSession({ impersonation: IMPERSONATING })) });
    renderWithSession(<Who />);
    expect(await screen.findByText(/write=false/)).toBeInTheDocument();
  });
});
