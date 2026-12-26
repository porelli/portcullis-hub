/**
 * Plan 9f Task 5: the person's AI connections and recent activity
 * (web/myai.js mineHtml, loadMine and disconnect): the rows and their
 * hooks, Disconnect's in-place confirm (Cancel focused), the DELETE and
 * its refusal, the activity (three, All, older and incomplete, the
 * confirm link only for a valid id; Review Focus 3), an unreadable read,
 * and nothing while impersonating but Copy and the tabs.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AIConnections } from './ai-connections';
import { ConnectAICard } from './connect-ai-card';
import { AXE_RULES, TOP, aiView, aline, app, companion, json, renderPeople, serve, shown, view } from './test-fixtures';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('<AIConnections>', () => {
  it('rows and hooks, Disconnect asks in place, Cancel focused', async () => {
    let reads = 0;
    let gone = false;
    let refuse = false;
    const s = serve({
      'GET /api/me/ai': () => {
        reads++;
        return json(gone ? aiView({ connections: [] }) : aiView());
      },
      'DELETE /api/me/ai/connections/mcp-claude': () => {
        if (refuse) return json({ error: 'Too many requests; try again in a minute.' }, 429);
        gone = true;
        return new Response(null, { status: 204 });
      },
    });
    const { container } = renderPeople(<AIConnections />);
    const li = await shown(container, '[data-mai-mine] [data-mai-conn]');
    expect(li.getAttribute('data-mai-client')).toBe('mcp-claude');
    expect(li.getAttribute('data-mai-label')).toBe('Claude');
    expect(li.textContent).toContain('Claude');
    expect(li.textContent).toContain('connected 2 Dec · last used');
    expect(li.textContent).toContain('until 2 Jan');
    expect(li.querySelector('[data-mai-conn-panel]')).toBeTruthy();
    expect(li.querySelector('[data-mai-conn-status]')!.getAttribute('role')).toBe('status');
    expect(container.textContent).toContain(
      'Disconnect ends all your Claude connectors at once. It stops new sign-ins and token refreshes for that client at once; requests already signed in can keep working for up to 5 minutes.'
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Ask in place; Cancel focused; Cancel sends nothing.
    const ask = li.querySelector<HTMLButtonElement>('[data-mai-act="disconnect"]')!;
    expect(ask.textContent).toBe('Disconnect…');
    fireEvent.click(ask);
    const panel = li.querySelector<HTMLElement>('[data-mai-conn-panel]')!;
    expect(panel.textContent).toContain(
      'Disconnect Claude? It must ask for your passkey and your consent again to reconnect.'
    );
    const cancel = panel.querySelector<HTMLButtonElement>('[data-mai-act="cancel"]')!;
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    fireEvent.click(cancel);
    await waitFor(() => expect(panel.textContent).toBe(''));
    expect(s.writes()).toEqual([]);

    // A refusal: the Hub's text in the row.
    refuse = true;
    fireEvent.click(li.querySelector<HTMLButtonElement>('[data-mai-act="disconnect"]')!);
    fireEvent.click(panel.querySelector<HTMLButtonElement>('[data-mai-act="disconnect-go"]')!);
    expect((await within(li).findByRole('alert')).textContent).toContain('Too many requests; try again in a minute');
    expect(li.querySelector('[data-mai-conn-status]')!.textContent).toBe('');

    // Go: Disconnecting…, the DELETE, then the read again.
    refuse = false;
    fireEvent.click(li.querySelector<HTMLButtonElement>('[data-mai-act="disconnect"]')!);
    const go = panel.querySelector<HTMLButtonElement>('[data-mai-act="disconnect-go"]')!;
    expect(go.textContent).toBe('Disconnect');
    fireEvent.click(go);
    expect(li.querySelector('[data-mai-conn-status]')!.textContent).toBe('Disconnecting…');
    expect(await screen.findByText('No AI connections yet.')).toBeTruthy();
    expect(s.writes().map((w) => `${w.method} ${w.path}`)).toEqual([
      'DELETE /api/me/ai/connections/mcp-claude',
      'DELETE /api/me/ai/connections/mcp-claude',
    ]);
    expect(reads).toBe(2);
  });

  it('activity: three, All, older and incomplete, the confirm link only for a valid id', async () => {
    const lines = [
      aline({ tool: 'list_files', instance: 'nextcloud-family' }),
      aline({
        tool: 'delete_document',
        instance: 'paperless',
        decision: 'confirm:ABCD-2345',
        decision_kind: 'confirm',
        confirmation_id: 'ABCD-2345',
      }),
      aline({
        tool: 'create_recipe',
        instance: 'mealie',
        decision: 'deny:read_only',
        decision_kind: 'deny',
        deny_code: 'read_only',
      }),
      aline({ tool: 'search', instance: 'nextcloud-family', decision: 'rate_limited', decision_kind: 'rate_limited' }),
      aline({
        tool: 'evil',
        instance: 'x',
        decision: 'confirm:bad id"><b>',
        decision_kind: 'confirm',
        confirmation_id: 'bad id"><b>',
      }),
    ];
    serve({
      'GET /api/me/ai': () =>
        json(aiView({ activity: lines, activity_older_not_loaded: true, activity_incomplete: true })),
    });
    const { container } = renderPeople(<AIConnections />);
    const mine = await shown(container, '[data-mai-mine] .mai-lines');
    const h = mine.parentElement!.querySelector('h3')!;
    expect(h.textContent).toBe('Recent AI activity · older activity isn’t loaded (some may be missing right now)');
    expect(h.querySelector('[data-mai-older]')).toBeTruthy();
    expect(h.querySelector('[data-mai-incomplete]')).toBeTruthy();
    const top = container.querySelector('[data-mai-mine] > .mai-lines')!;
    const items = [...top.querySelectorAll('li')];
    expect(items.length).toBe(3);
    expect(items.map((l) => l.querySelector('code')!.textContent)).toEqual([
      'nextcloud-family__list_files',
      'paperless__delete_document',
      'mealie__create_recipe',
    ]);
    expect(items[0]!.textContent).toContain('allowed');
    expect(items[1]!.textContent).toContain('waiting for your confirmation');
    expect(items[2]!.textContent).toContain('refused: read only');
    // Never colour alone: each tag has its icon and words.
    for (const l of items) expect(l.querySelector('span svg')).toBeTruthy();
    const link = within(items[1] as HTMLElement).getByRole('link', { name: 'Review on the confirm page' });
    expect(link.getAttribute('href')).toBe('/confirm/?id=ABCD-2345');
    // A visible time, in Hub time.
    expect(items[0]!.querySelector('time')!.textContent).toBe('22 Dec, 10:40');

    const all = container.querySelector<HTMLDetailsElement>('details.mai-all')!;
    expect(all.querySelector('summary')!.textContent).toBe('All (5)');
    const rest = [...all.querySelectorAll('li')];
    expect(rest.length).toBe(2);
    expect(rest[0]!.textContent).toContain('rate limited');
    // An id that isn't one: no link, and the words only.
    expect(rest[1]!.querySelector('a')).toBeNull();
    expect(rest[1]!.textContent).toContain('waiting for your confirmation');
    expect(all.querySelector('b')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('none yet', async () => {
    serve({ 'GET /api/me/ai': () => json(aiView({ connections: [] })) });
    const { container } = renderPeople(<AIConnections />);
    await shown(container, '[data-mai-mine] h3');
    expect(container.textContent).toContain('No AI connections yet.');
    expect(container.textContent).toContain('none yet');
    expect(container.querySelector('[data-mai-older]')).toBeNull();
    expect(container.querySelector('[data-mai-incomplete]')).toBeNull();
  });

  it('connections unreadable', async () => {
    serve({ 'GET /api/me/ai': () => json({ error: 'the gate is down' }, 503) });
    const { container } = renderPeople(
      <ConnectAICard
        view={view({ ai: TOP, apps: [app({ id: 'nc', name: 'Nextcloud', ai: { companions: [companion()] } })] })}
      />
    );
    expect(await screen.findByText('Your AI connections can’t be read right now. Try again later.')).toBeTruthy();
    expect(container.textContent).toContain('All my apps');
    expect(container.querySelector('[data-mai-tabs]')).toBeTruthy();
    expect(container.textContent).not.toContain('the gate is down');
  });

  it('impersonating: Disconnect is off; Copy and the tabs still work', async () => {
    serve({ 'GET /api/me/ai': () => json(aiView()) }, { imp: true });
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const { container } = renderPeople(
      <ConnectAICard
        view={view({ ai: TOP, apps: [app({ id: 'nc', name: 'Nextcloud', ai: { companions: [companion()] } })] })}
      />
    );
    const li = await shown(container, '[data-mai-conn]');
    await waitFor(() => expect(screen.getAllByText(READ_ONLY_REASON).length).toBeGreaterThan(0));
    const ask = li.querySelector<HTMLButtonElement>('[data-mai-act="disconnect"]')!;
    expect(ask).toBeDisabled();
    fireEvent.click(ask);
    expect(li.querySelector('[data-mai-act="disconnect-go"]')).toBeNull();
    const copy = container.querySelector<HTMLButtonElement>('[data-mai-copy="https://mcp.example.org/mcp"]')!;
    expect(copy).not.toBeDisabled();
    fireEvent.click(copy);
    expect(writeText).toHaveBeenCalledWith('https://mcp.example.org/mcp');
    const set = container.querySelector('[data-mai-tabs]')!;
    fireEvent.click(set.querySelector('[data-mai-tab="claude_code"]')!);
    await waitFor(() =>
      expect(set.querySelector('[data-mai-tab="claude_code"]')!.getAttribute('aria-selected')).toBe('true')
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
