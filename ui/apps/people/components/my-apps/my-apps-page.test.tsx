/**
 * Plan 9f Task 3: the /my-apps/ page (web/myapps.js render() and load()):
 * the header and Refresh, the list in the answer's order, the empty and
 * read-error states, the AI box only with an AI card, and only the newest
 * read draws (Review Focus 5, the old T15 M3).
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { MyAppsPage, hasAICard } from './my-apps-page';
import { AXE_RULES, aiView, app, companion, json, renderPeople, serve, shown, TOP, view } from './test-fixtures';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('<MyAppsPage>', () => {
  it('header, Refresh, the list, empty and the read error', async () => {
    let reads = 0;
    let answer: () => Response = () =>
      json(view({ apps: [app({ id: 'b', name: 'Bravo' }), app({ id: 'a', name: 'Alpha' })] }));
    serve({
      'GET /api/me/apps': () => {
        reads++;
        return answer();
      },
      'GET /api/me/ai': () => json(aiView()),
    });
    const { container } = renderPeople(<MyAppsPage />);
    const list = await shown(container, '[data-ma-list] [data-ma-app]');
    expect(list).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'My apps' })).toBeTruthy();
    expect(container.textContent).toContain(
      'The apps you can open, with your own settings in each and where each comes from'
    );
    expect(container.textContent).toContain(
      'Administrators set most values; the ones with an input are yours to enter.'
    );
    // In the answer's order.
    expect(
      [...container.querySelectorAll('[data-ma-list] [data-ma-app]')].map((a) => a.getAttribute('data-ma-app'))
    ).toEqual(['b', 'a']);
    // No AI apps and no top-level ai: no card box.
    expect(container.querySelector('[data-mai-box]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Refresh reads again; empty.
    answer = () => json(view({ apps: [] }));
    const refresh = container.querySelector<HTMLButtonElement>('[data-ma-act="reload"]')!;
    expect(refresh.textContent).toBe('Refresh');
    fireEvent.click(refresh);
    expect(await screen.findByRole('heading', { name: 'No apps yet' })).toBeTruthy();
    expect(container.textContent).toContain('No apps are available to you yet.');
    expect(reads).toBe(2);

    // A read error: the Hub's text, inline.
    answer = () => new Response('The directory is unavailable right now.', { status: 503 });
    fireEvent.click(refresh);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Could not load your apps: The directory is unavailable right now. Try Refresh.');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // With the top-level ai: the card's box, above the list.
    answer = () => json(view({ ai: TOP, apps: [app({ id: 'a', name: 'Alpha' })] }));
    fireEvent.click(refresh);
    const box = await shown(container, '[data-mai-box]');
    expect(
      box.compareDocumentPosition(container.querySelector('[data-ma-list]')!) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it('the AI box only with an AI card', () => {
    expect(hasAICard(undefined)).toBe(false);
    expect(hasAICard(view({ apps: [app()] }))).toBe(false);
    expect(hasAICard(view({ apps: [app({ ai: { companions: [] } })] }))).toBe(false);
    expect(hasAICard(view({ apps: [app({ ai: { companions: [companion()] } })] }))).toBe(true);
    expect(hasAICard(view({ ai: TOP }))).toBe(true);
  });

  it('only the newest read draws', async () => {
    let n = 0;
    const gates: Array<(r: Response) => void> = [];
    serve({
      'GET /api/me/apps': () => {
        n++;
        if (n === 1) return json(view({ apps: [app({ id: 'first', name: 'First' })] }));
        return new Promise<Response>((resolve) => gates.push(resolve));
      },
      'GET /api/me/ai': () => json(aiView()),
    });
    const { container } = renderPeople(<MyAppsPage />);
    await shown(container, '[data-ma-app="first"]');
    const refresh = container.querySelector<HTMLButtonElement>('[data-ma-act="reload"]')!;
    fireEvent.click(refresh); // read 2 (answered last, stale)
    fireEvent.click(refresh); // read 3 (answered first, newest)
    await waitFor(() => expect(gates.length).toBe(2));
    gates[1]!(json(view({ apps: [app({ id: 'newest', name: 'Newest' })] })));
    await shown(container, '[data-ma-app="newest"]');
    gates[0]!(json(view({ apps: [app({ id: 'stale', name: 'Stale' })] })));
    await new Promise((r) => setTimeout(r, 20));
    expect(container.querySelector('[data-ma-app="stale"]')).toBeNull();
    expect(container.querySelector('[data-ma-app="newest"]')).not.toBeNull();
  });
});
