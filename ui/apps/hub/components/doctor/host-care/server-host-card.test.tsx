/**
 * <ServerHostCard> and <HostSettingsSheet> (host care plan 03 Task 6): a
 * 404 shows no card; off is one line; unreadable says so without a guess;
 * a failed read keeps the last answer marked as old; a 409 in the sheet
 * shows the Hub's off text; read only while impersonating.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient } from '@tanstack/react-query';
import { READ_ONLY_REASON, Toaster } from '@portcullis/ui';
import { stubWide } from '../../../test/test-render';
import { IMPERSONATING, json, makeSession, mockApi, renderWithSession } from '../../../../../packages/ui/test/session-fixture';
import { status, view } from '../../../test/fixtures/host-care';
import { zonedTime } from '../../../lib/host-care/model';
import { ServerHostCard } from './server-host-card';

const PATH = '/api/servers/primary/hostcare';
const OFF_409 = 'host care is off on primary: enable it on the host with ./portcullis host enable';

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function render(routes: Parameters<typeof mockApi>[0], session = makeSession()) {
  mockApi({ 'GET /api/session': () => json(session), ...routes });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderWithSession(
    <>
      <ServerHostCard id="primary" name="This server" />
      <Toaster />
    </>,
    client
  );
}

const text = (body: string, status: number) =>
  new Response(body + '\n', { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

describe('<ServerHostCard>', () => {
  it('a 404 shows no card', async () => {
    const r = render({ [`GET ${PATH}`]: () => json({ error: 'server primary not found' }, 404) });
    await waitFor(() => expect(r.client.getQueryState(['hostcare', 'primary'])?.status).toBe('error'));
    expect(r.container.querySelector('[data-hc-card]')).toBeNull();
  });

  it('off is the one line, no button, no badge', async () => {
    const r = render({ [`GET ${PATH}`]: () => json(view({ state: 'off', status: null })) });
    const card = await waitFor(() => {
      const el = r.container.querySelector('[data-hc-card="primary"]');
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    expect(card.textContent).toBe('Host care is off on This server. To turn it on, run ./portcullis host enable on that server.');
    expect(within(card).queryAllByRole('button')).toHaveLength(0);
    expect(card.querySelector('[data-hc-badge]')).toBeNull();
  });

  it('unreadable says so, with no class, and keeps the writes', async () => {
    render({ [`GET ${PATH}`]: () => json(view({ state: 'unreadable', status: null })) });
    expect(await screen.findByText("Can't read host care's status.")).toBeTruthy();
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Change settings',
      'Reboot now',
      'Reboot in the next window',
    ]);
  });

  it('unreadable still shows the pending settings and request', async () => {
    render({
      [`GET ${PATH}`]: () =>
        json(
          view({
            state: 'unreadable',
            status: null,
            pending_settings: {
              v: 1, seq: 8, mode: 'A', window: { days: ['mon'], start: '01:00', minutes: 60 }, grace_days: 7,
              updates: 'all', written_at: '2026-04-20T09:00:30Z', actor: 'alice',
            },
            pending_request: { v: 1, id: '3f9a0c1d2e4b5a69', kind: 'reboot_now', at: '2026-04-20T09:00:40Z', actor: 'alice' },
          })
        ),
    });
    expect(await screen.findByText('Waiting for the host to apply (seq 8): Mode A · window Mon 01:00 for 1 h · grace 7 days · all updates')).toBeTruthy();
    expect(screen.getByText('Reboot request sent (now): waiting for the host to take it.')).toBeTruthy();
  });

  it('a failed read keeps the last answer, marked as old', async () => {
    let fail = false;
    const r = render({ [`GET ${PATH}`]: () => (fail ? text('upstream timeout', 502) : json(view())) });
    await screen.findByRole('button', { name: 'Change settings' });
    fail = true;
    await r.client.refetchQueries({ queryKey: ['hostcare', 'primary'] });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/^Host care's status can't be read right now: upstream timeout\. What follows was read at .+ and may be out of date\.$/);
    expect(r.container.querySelector('[data-hc-old]')).not.toBeNull();
    expect(r.container.querySelector('[data-hc-settings]')?.textContent).toBe(
      'Mode C · window Sun 03:00 for 2 h · grace 14 days · security updates'
    );
    // The dialog doesn't present the old answer as current either.
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reboot now' }));
    const dlg = await screen.findByRole('dialog');
    expect(dlg.querySelector('[data-hc-dialog-stale]')?.textContent).toBe(
      "Host care's status can't be read; the request runs when host care next reads it."
    );
    expect(dlg.querySelector('[data-hc-earliest]')).toBeNull();
  });

  it('unreadable: the sheet warns and says it shows the defaults', async () => {
    const user = userEvent.setup();
    render({ [`GET ${PATH}`]: () => json(view({ state: 'unreadable', status: null })) });
    await user.click(await screen.findByRole('button', { name: 'Change settings' }));
    const sheet = await screen.findByRole('dialog', { name: 'Host care on This server' });
    expect(sheet.querySelector('[data-hc-sheet-stale]')?.textContent).toBe(
      "Host care's status can't be read; the settings apply when host care next reads it. The form shows the defaults, not this server's settings."
    );
  });

  it('the reboot dialog says a held request expires, and names a hold with its command as code', async () => {
    const user = userEvent.setup();
    render({
      [`GET ${PATH}`]: () =>
        json(
          view({
            status: status({
              reboot: {
                last: { at: '2026-04-20T06:01:00Z', by: 'hostcare', result: 'healthy', detail: '' },
                hold: { since: '2026-04-20T06:30:00Z', why: 'unhealthy after the reboot' },
              },
            }),
          })
        ),
    });
    await user.click(await screen.findByRole('button', { name: 'Reboot now' }));
    const dlg = await screen.findByRole('dialog');
    expect(dlg.querySelector('[data-hc-expires]')?.textContent).toBe(
      'This request expires before then and will not run. Ask for the next window instead, or run ./portcullis host reboot on the server.'
    );
    const hold = dlg.querySelector('[data-hc-hold]');
    expect(hold?.textContent).toBe(
      "A boot-loop hold is set: this request won't run until you clear it with sudo ./portcullis host clear-hold on This server."
    );
    expect(hold?.querySelector('code')?.textContent).toBe('sudo ./portcullis host clear-hold');
  });

  it('Kubernetes: the reboot dialog draws the window start in the pinned zone, not the report’s', async () => {
    const user = userEvent.setup();
    const start = '2026-04-26T07:00:00Z';
    mockApi({
      'GET /api/session': () => json(makeSession()),
      'GET /api/servers/n2/hostcare': () =>
        json(
          view({
            server: 'n2',
            zone: 'America/New_York',
            status: status({ server: 'n2', carrier: 'kubernetes', reboot: { window_next: { start, end: '2026-04-26T09:00:00Z' } } }),
          })
        ),
    });
    renderWithSession(<ServerHostCard id="n2" name="n2" kube nodes={3} />, new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    await user.click(await screen.findByRole('button', { name: 'Reboot in the next window' }));
    const dlg = await screen.findByRole('dialog');
    expect(dlg.textContent).toContain(`(${zonedTime('America/New_York', start)})`);
    expect(dlg.textContent).not.toContain(zonedTime('Europe/Rome', start));
  });

  it('values a newer hostcare adds (§21.18) show as they came: a refusal why, a kernel category', async () => {
    type St = ReturnType<typeof status>;
    const r = render({
      [`GET ${PATH}`]: () =>
        json(
          view({
            status: status({
              settings: { refused: { seq: 9, why: 'too_old' as NonNullable<St['settings']['refused']>['why'] } },
              kernel: {
                groups: [
                  {
                    id: '0123456789abcdef', category: 'gpu_error' as St['kernel']['groups'][number]['category'], subject: 'gpu0',
                    container_id: null, severity: 'warning', count: 2, first_at: '2026-04-20T08:00:00Z',
                    last_at: '2026-04-20T08:30:00Z', sample: 'x',
                  },
                ],
              },
            }),
          })
        ),
    });
    await screen.findByRole('button', { name: 'Change settings' });
    expect(r.container.querySelector('[data-hc-refused]')?.textContent).toBe('The host refused the settings (seq 9): too_old.');
    const row = r.container.querySelector('[data-hc-group="0123456789abcdef"]') as HTMLElement;
    expect(row.textContent).toContain('gpu_error');
    expect(row.textContent).toContain('on gpu0');
  });

  it('no settings yet reads without a double colon', async () => {
    render({
      [`GET ${PATH}`]: () =>
        json(
          view({
            status: status({ settings: { source: 'none', seq: null, effective: null } }),
            pending_settings: {
              v: 1, seq: 1, mode: 'A', window: { days: ['mon'], start: '01:00', minutes: 60 }, grace_days: 7,
              updates: 'all', written_at: '2026-04-20T09:00:30Z', actor: 'alice',
            },
          })
        ),
    });
    await screen.findByRole('button', { name: 'Change settings' });
    expect(document.querySelector('[data-hc-settings]')?.textContent).toBe('In effect: none yet (report only)');
  });

  it('a 409 in the sheet shows the Hub off text', async () => {
    const user = userEvent.setup();
    render({
      [`GET ${PATH}`]: () => json(view()),
      [`PUT ${PATH}/settings`]: () => text(OFF_409, 409),
    });
    await user.click(await screen.findByRole('button', { name: 'Change settings' }));
    const sheet = await screen.findByRole('dialog', { name: 'Host care on This server' });
    await user.click(within(sheet).getByRole('button', { name: 'Save' }));
    expect((await within(sheet).findByRole('alert')).textContent).toBe(OFF_409);
  });

  it('read only while impersonating: every write off with the reason', async () => {
    render({ [`GET ${PATH}`]: () => json(view()) }, makeSession({ impersonation: IMPERSONATING }));
    for (const name of ['Change settings', 'Reboot now', 'Reboot in the next window']) {
      const b = (await screen.findByRole('button', { name })) as HTMLButtonElement;
      expect(b.disabled).toBe(true);
      const ids = (b.getAttribute('aria-describedby') || '').split(' ');
      expect(ids.map((id) => document.getElementById(id)?.textContent)).toContain(READ_ONLY_REASON);
    }
  });

  it.each([
    ['its last status', view({ server: 'nas-garage', state: 'stale', status: status({ server: 'nas-garage', carrier: 'worker' }) })],
    ['no last status', view({ server: 'nas-garage', state: 'unreadable', status: null })],
  ])('an offline worker with %s offers no writes and says why', async (_, answer) => {
    mockApi({ 'GET /api/session': () => json(makeSession()), 'GET /api/servers/nas-garage/hostcare': () => json(answer) });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const r = renderWithSession(<ServerHostCard id="nas-garage" name="NAS" offline />, client);
    for (const name of ['Change settings', 'Reboot now', 'Reboot in the next window']) {
      const b = (await screen.findByRole('button', { name })) as HTMLButtonElement;
      expect(b.disabled).toBe(true);
      const ids = (b.getAttribute('aria-describedby') || '').split(' ');
      expect(ids.map((id) => document.getElementById(id)?.textContent)).toContain(
        "This server is offline: settings and reboot requests can't reach it until it's back."
      );
    }
    // The last status stays on the card.
    if (answer.status) {
      expect(r.container.querySelector('[data-hc-settings]')?.textContent).toMatch(/^Mode C/);
      // Offline, never "stale" (final review M-b).
      expect(r.container.querySelector('[data-hc-badge]')?.textContent).toBe('Offline');
      expect(r.container.querySelector('[data-hc-stale]')?.textContent).toMatch(/^NAS is offline: its status was last read .+ ago, at /);
    } else expect(screen.getByText("Can't read host care's status.")).toBeTruthy();
  });
});
