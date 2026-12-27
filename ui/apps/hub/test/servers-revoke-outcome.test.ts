/**
 * Plan 7f Task 3: revokeOutcome (web/servers.js, TestRevokeOutcomePolls),
 * case for case. A revoke whose answer was lost is followed on GET
 * /api/servers until the node is revoked and confirmed, parked (from
 * problem.code, never the error text) or gone (when it was listed
 * before); a Hub that doesn't answer is waited for; a node still listed
 * ready or offline for 2 min is reported unrevoked; 30 min without an
 * outcome is unknown. Only GETs: the revoke is never sent again.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { SessionLostError, type ServerView, type ServersPage } from '@portcullis/api';
import { json, mockApi } from '../../../packages/ui/test/session-fixture';
import { revokeOutcome, type RevokeDeps } from '../lib/hub-settings/servers/revoke-outcome';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Answer = 'down' | ServerView[];

const n3 = (state: ServerView['state'], confirmed: boolean, over: Partial<ServerView> = {}): ServerView[] => [
  {
    id: 'n3',
    name: 'Attic Pi',
    state,
    revoke_confirmed: confirmed,
    runtime: '',
    rootless: false,
    arch: '',
    cpus: 0,
    mem_bytes: 0,
    disk_total: 0,
    disk_free: 0,
    data_total: 0,
    data_free: 0,
    instances: [],
    problem: null,
    backup_schedule: null,
    ...over,
  },
];

/** The old test's harness: answers in turn (the last repeats), a clock that moves 3 s per sleep. */
async function run(seq: Answer[], listed: boolean) {
  let i = 0;
  let clock = 0;
  let calls = 0;
  const slept: number[] = [];
  const d: RevokeDeps = {
    get: () => {
      calls++;
      const a = seq[Math.min(i++, seq.length - 1)]!;
      return a === 'down'
        ? Promise.reject(new Error('502'))
        : Promise.resolve({
            servers: a,
            fresh_auth: null,
            add_kind: 'cluster-node',
          } as ServersPage);
    },
    sleep: (ms) => {
      slept.push(ms);
      clock += 3000;
      return Promise.resolve();
    },
    now: () => clock,
    name: (id) => (id === 'n3' ? 'Attic Pi' : id),
  };
  const out = await revokeOutcome('n3', listed, d);
  return { ...out, calls, clock, slept };
}

describe('revokeOutcome', () => {
  it('outcomes, case for case', async () => {
    const parkedText = 'revoked; waiting for quorum to remove its etcd member';
    const cases: [string, Answer[], boolean, string][] = [
      ['down, then revoked unconfirmed, then confirmed', ['down', 'down', n3('revoked', false), n3('revoked', true)], true, 'revoked'],
      [
        'parked',
        [
          n3('revoked', true, {
            error: parkedText,
            problem: { code: 'revoke_parked', since: '2026-12-22T12:00:00Z' },
          }),
        ],
        true,
        'parked',
      ],
      ['gone, listed before', ['down', []], true, 'gone'],
      ['ready for 2 min', [n3('ready', false)], true, 'unrevoked'],
      ['offline for 2 min', [n3('offline', false)], true, 'unrevoked'],
      ['removing, then gone', [n3('removing', false), []], true, 'gone'],
      ['never answers', ['down'], true, 'unknown'],
    ];
    for (const [name, seq, listed, state] of cases) {
      const got = await run(seq, listed);
      expect(got.state, name).toBe(state);
    }

    // The texts and tones.
    expect(await run([n3('revoked', true)], true)).toMatchObject({
      state: 'revoked',
      text: 'Revoked.',
      tone: 'success',
    });
    expect(
      await run(
        [
          n3('revoked', true, {
            error: parkedText,
            problem: { code: 'revoke_parked', since: '0001-01-01T00:00:00Z' },
          }),
        ],
        true,
      ),
    ).toMatchObject({
      state: 'parked',
      text: 'Revoked (parked): ' + parkedText,
      tone: 'warn',
    });
    expect(await run([[]], true)).toMatchObject({
      state: 'gone',
      text: 'Revoked: Attic Pi is no longer listed.',
      tone: 'success',
    });
    expect(await run([n3('ready', false)], true)).toMatchObject({
      state: 'unrevoked',
      text: "The Hub lists Attic Pi as ready: its revoke wasn't recorded. Revoke it again (a finished revoke answers at once).",
      tone: 'danger',
    });
    expect(await run(['down'], true)).toMatchObject({
      state: 'unknown',
      text: "The outcome of the revoke of Attic Pi isn't known after 30 min: check this list again.",
      tone: 'danger',
    });

    // Parked comes from problem.code, never the error text: the parked
    // words without the code are a plain revoke, and the code without them
    // is parked.
    expect((await run([n3('revoked', true, { error: parkedText })], true)).state).toBe('revoked');
    expect(
      (
        await run(
          [
            n3('revoked', true, {
              error: 'anything',
              problem: { code: 'revoke_parked', since: '2026-12-22T12:00:00Z' },
            }),
          ],
          true,
        )
      ).state,
    ).toBe('parked');
    // Revoked but not confirmed waits (to unknown at 30 min).
    expect((await run([n3('revoked', false)], true)).state).toBe('unknown');

    // Not listed before: gone is no outcome (waits, then unknown).
    const never = await run([[]], false);
    expect(never.state).toBe('unknown');
    expect(never.clock).toBeGreaterThanOrEqual(30 * 60 * 1000);

    // Ready waits 2 min (40 polls of 3 s), not less.
    const ready = await run([n3('ready', false)], true);
    expect(ready.clock).toBeGreaterThanOrEqual(2 * 60 * 1000);
    expect(ready.clock).toBeLessThanOrEqual(2 * 60 * 1000 + 3000);
    // A row that leaves ready starts the 2 min again.
    const flap = await run([...Array(30).fill(n3('ready', false)), n3('removing', false), n3('ready', false)], true);
    expect(flap.state).toBe('unrevoked');
    expect(flap.clock).toBeGreaterThanOrEqual(31 * 3000 + 2 * 60 * 1000);

    // Every pause is 3 s; 30 min is at most 600 reads.
    expect(new Set(never.slept)).toEqual(new Set([3000]));
    expect(never.calls).toBeLessThanOrEqual(600);
  });

  it('a lost session ends the watch: no further read', async () => {
    const get = vi.fn(() => Promise.reject(new SessionLostError()));
    // Rejects so that polling on would fail here instead of looping.
    const sleep = vi.fn(() => Promise.reject(new Error('polled again')));
    await expect(revokeOutcome('n3', true, { get, sleep })).rejects.toBeInstanceOf(SessionLostError);
    expect(get).toHaveBeenCalledOnce();
    expect(sleep).not.toHaveBeenCalled();
  });

  it('reads nothing while the tab is hidden', async () => {
    let state: DocumentVisibilityState = 'hidden';
    vi.stubGlobal('document', {
      get visibilityState() {
        return state;
      },
    });
    let waits = 0;
    const get = vi.fn(async () => ({ servers: n3('revoked', true) }) as ServersPage);
    const sleep = () => {
      if (++waits === 3) state = 'visible';
      return Promise.resolve();
    };
    expect((await revokeOutcome('n3', true, { get, sleep })).state).toBe('revoked');
    expect(waits).toBe(3);
    expect(get).toHaveBeenCalledOnce();
  });

  it('only GETs, under fake timers', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(Date.parse('2026-12-22T12:00:00Z'));
    let reads = 0;
    const fetchMock = mockApi({
      'GET /api/servers': () => {
        reads++;
        if (reads === 1) return json({ error: 'the Hub is starting' }, 503);
        if (reads === 2)
          return json({
            servers: n3('revoked', false),
            fresh_auth: null,
            add_kind: 'cluster-node',
          });
        return json({
          servers: n3('revoked', true),
          fresh_auth: null,
          add_kind: 'cluster-node',
        });
      },
    });
    let settled = false;
    const p = revokeOutcome('n3', true).then((o) => {
      settled = true;
      return o;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(reads).toBe(1);
    await vi.advanceTimersByTimeAsync(2999);
    expect(reads).toBe(1); // every 3 s, not sooner
    await vi.advanceTimersByTimeAsync(1);
    expect(reads).toBe(2);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(3000);
    expect(reads).toBe(3);
    const out = await p;
    expect(out).toMatchObject({ state: 'revoked', text: 'Revoked.' });
    // The default name is the id; nothing but GET /api/servers was asked.
    for (const [req] of fetchMock.mock.calls) {
      expect((req as Request).method).toBe('GET');
      expect(new URL((req as Request).url).pathname).toBe('/api/servers');
    }
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // Gone with the default name: the id.
    mockApi({
      'GET /api/servers': () => json({ servers: [], fresh_auth: null, add_kind: 'worker' }),
    });
    const gone = revokeOutcome('n3', true);
    await vi.advanceTimersByTimeAsync(0);
    expect(await gone).toMatchObject({
      state: 'gone',
      text: 'Revoked: n3 is no longer listed.',
    });
  });
});
