import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import BackupsRoute from '../../app/backups/page';
import { AXE_RULES } from '../../test/test-render';
import { NOW, core, doctor, entry, run, sched } from './test-fixtures';
import { renderPage } from '../../test/instance-render';
import { json, makeSession, mockApi, type Route } from '../../../../packages/ui/test/session-fixture';
let search = '';
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search),
  usePathname: () => '/backups',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => {
  search = '';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function serve(over: Record<string, Route> = {}) {
  const calls: Record<string, number> = {};
  const routes: Record<string, Route> = {
    'GET /api/session': () => json(makeSession()),
    'GET /api/backups/core': () => json(core({ local: run(2, 60, 2048) })),
    'GET /api/backups/schedules': () => json([sched()]),
    'GET /api/backups': () =>
      json([entry(), entry({ archive: 'vault/20261217T000000Z.tar', instance: 'vault', created_at: '2026-12-17T00:00:00Z' })]),
    'GET /api/doctor': () => json(doctor()),
    'GET /api/instances/ops': () => json({}),
    ...over,
  };
  const counted: Record<string, Route> = {};
  for (const [k, r] of Object.entries(routes)) {
    counted[k] = (req) => {
      calls[k] = (calls[k] || 0) + 1;
      return r(req);
    };
  }
  mockApi(counted);
  return calls;
}

const loaded = () =>
  waitFor(() => {
    const c = document.querySelector('#backups-core');
    if (!c || c.querySelector('[data-bk-loading]') || !document.querySelector('[data-bk-sched]')) throw new Error('loading');
  });

describe('<BackupsPage>', () => {
  it('renders in #backups-root with three sections', async () => {
    serve();
    const { container } = renderPage(<BackupsRoute />);
    await loaded();
    const root = document.querySelector<HTMLElement>('#backups-root')!;
    expect(within(root).getByRole('heading', { level: 1, name: 'Backups' })).toBeTruthy();
    // The full status line, the archives' read included (on the phone too: R14).
    await waitFor(() =>
      expect(root.querySelector('[data-bk-status]')).toHaveTextContent(
        '2 archives · 2.0 GiB · 2 instances · core: local 2 hours ago'
      )
    );
    expect(root).toHaveTextContent(
      "Where the copies of this server's data are, as far as the Hub can see: the core backup, the scheduled instance backups and every instance archive."
    );
    const core = root.querySelector('#backups-core[data-bk-core]')!;
    const scheds = root.querySelector('[data-bk-scheds]')!;
    expect(core).toBeTruthy();
    expect(scheds).toBeTruthy();
    // Side by side from lg, stacked below.
    expect(core.parentElement).toBe(scheds.parentElement);
    expect(core.parentElement!.className).toContain('lg:grid-cols-2');
    expect(root.querySelector('[data-bk-sched="primary"]')).toBeTruthy();
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('section=core scrolls to the core card', async () => {
    search = 'section=core';
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    serve({
      'GET /api/backups/core': async () => {
        await gate;
        return json(core({ local: run(2, 60, 2048) }));
      },
    });
    renderPage(<BackupsRoute />);
    await waitFor(() => expect(document.querySelector('#backups-core [data-bk-loading]')).toBeTruthy());
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    release();
    await loaded();
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1));
    const scroll = Element.prototype.scrollIntoView as unknown as ReturnType<typeof vi.fn>;
    expect(scroll.mock.contexts[0]).toBe(document.querySelector('#backups-core'));
    expect((scroll.mock.contexts[0] as Element).querySelector('dl')).toBeTruthy();
    // Once: a later render doesn't scroll again.
    await new Promise((r) => setTimeout(r, 20));
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it('a failing section shows its error and Try again refetches only it', async () => {
    let fail = true;
    const calls = serve({
      'GET /api/backups/schedules': () => (fail ? json({ error: "the Hub couldn't reach nas-2's agent" }, 502) : json([sched()])),
    });
    renderPage(<BackupsRoute />);
    const scheds = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-bk-scheds]');
      if (!el || !within(el).queryByRole('alert')) throw new Error('no error yet');
      return el;
    });
    expect(within(scheds).getByRole('alert')).toHaveTextContent(
      "Can't be read: the Hub couldn't reach nas-2's agent. The other sections still load."
    );
    // The others still render.
    await waitFor(() => expect(document.querySelector('#backups-core dl')).toBeTruthy());
    await waitFor(() => expect(document.querySelector('[data-bk-status]')).toHaveTextContent('2 archives'));
    const before = { ...calls };

    fail = false;
    await userEvent.click(within(scheds).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(document.querySelector('[data-bk-sched="primary"]')).toBeTruthy());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(calls['GET /api/backups/schedules']).toBe((before['GET /api/backups/schedules'] ?? 0) + 1);
    expect(calls['GET /api/backups/core']).toBe(before['GET /api/backups/core']);
    expect(calls['GET /api/backups']).toBe(before['GET /api/backups']);
  });
});
