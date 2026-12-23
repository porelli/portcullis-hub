import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { AIActivityResponse } from '@portcullis/api';
import { AIActivity } from './ai-activity';
import { AITab } from './ai-tab';
import { aiView, line, stopped } from './test-fixtures';
import { AXE_RULES, linkHref, stubWide } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { FAMILY } from '../../test/fixtures/instance';
import { json } from '../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

const ACTIVITY = 'GET /api/ai/activity';

/** The mockup's three rows, plus a rate-limited one. */
const lines = [
  line(),
  line({ time: '2026-12-22T07:59:00', tool: 'delete_file', decision: 'confirm:c-1', confirmation_id: 'c-1' }),
  line({ time: '2026-12-21T22:10:00', user: '', client: '', tool: '', method: 'tools/list', decision: 'deny:no valid token' }),
  line({ time: '2026-12-21T22:00:00', decision: 'rate_limited' }),
];
const answer = (o: Partial<AIActivityResponse> = {}): AIActivityResponse => ({
  lines,
  incomplete: false,
  older_not_loaded: false,
  ...o,
});

beforeEach(() => {
  stubWide(true);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 23, 9, 0, 0));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const rows = () => Array.from(document.querySelectorAll<HTMLElement>('[data-ai-row]'));

describe('<AIActivity>', () => {
  it('activity: (no valid token), unknown, decision words; error inline', async () => {
    const sent = servePage({ routes: { [ACTIVITY]: () => json(answer()) } });
    const { container } = renderPage(<AIActivity id={FAMILY} />);
    await waitFor(() => expect(rows()).toHaveLength(4));
    const req = sent.find((s) => s.path === '/api/ai/activity')!;
    expect(new URLSearchParams(req.query).get('instance')).toBe(FAMILY);
    expect(new URLSearchParams(req.query).get('n')).toBe('20');
    const box = q('[data-ai-activity]')!;
    expect(within(box).getByRole('heading', { level: 2 })).toHaveTextContent('Recent AI activity');
    expect(within(box).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Time', 'Person', 'Client', 'What', 'Decision']);
    const cells = (r: HTMLElement) => Array.from(r.querySelectorAll('td')).map((td) => td.textContent);
    expect(cells(rows()[0]!)).toEqual([
      '22 Dec 07:58',
      'lea',
      'claude-desktop',
      `${FAMILY}__list_filesnextcloud-mcp · gate`,
      '✓ allowed',
    ]);
    expect(cells(rows()[1]!)[4]).toBe('⏸ waiting for confirmation');
    // No person, no client: their words; the method when no tool.
    expect(cells(rows()[2]!)).toEqual([
      '21 Dec 22:10',
      '(no valid token)',
      'unknown',
      'tools/listnextcloud-mcp · gate',
      '✗ denied: no valid token',
    ]);
    expect(cells(rows()[3]!)[4]).toBe('rate limited');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // The phone: the same words, stacked.
    cleanup();
    stubWide(false);
    servePage({ routes: { [ACTIVITY]: () => json(answer()) } });
    renderPage(<AIActivity id={FAMILY} />);
    await waitFor(() => expect(rows()).toHaveLength(4));
    expect(rows()[2]).toHaveTextContent('(no valid token)');
    expect(rows()[2]).toHaveTextContent('unknown');
    expect(rows()[2]).toHaveTextContent('✗ denied: no valid token');

    // A read error shows inline in the card, and the rest of the tab works.
    cleanup();
    stubWide(true);
    servePage({
      routes: {
        [`GET /api/instances/${FAMILY}/ai`]: () => json(aiView()),
        [ACTIVITY]: () => json({ error: "the gate's access log can't be read" }, 503),
      },
    });
    renderPage(<AITab inst={stopped} />);
    const alert = await waitFor(() => {
      const a = q('[data-ai-activity] [role="alert"]');
      if (!a) throw new Error('no alert');
      return a;
    });
    expect(alert).toHaveTextContent("the gate's access log can't be read");
    expect(q('[data-ai-companion="nextcloud-mcp"]')).not.toBeNull();
    expect(q<HTMLButtonElement>('[data-ai-save]')!.disabled).toBe(false);
    expect(q('[data-ai-audit]')).toBeNull();
  });

  it('older and incomplete', async () => {
    servePage({ routes: { [ACTIVITY]: () => json(answer({ incomplete: true, older_not_loaded: true })) } });
    renderPage(<AIActivity id={FAMILY} />);
    await waitFor(() => expect(rows()).toHaveLength(4));
    const box = q('[data-ai-activity]')!;
    expect(q('[data-ai-incomplete]')).toHaveTextContent(
      "Some AI requests may be missing: a gate replica's access log couldn't all be read right now."
    );
    // data-ai-older: the old UI's note when older lines aren't loaded.
    expect(q('[data-ai-older]')).toHaveTextContent("Older activity isn't loaded.");
    expect(box).toHaveTextContent(
      "The newest 20 requests from the gate's access log (never the arguments or results). All of them: the Audit tab, “via AI”."
    );
    const audit = q('[data-ai-audit]')!;
    expect(audit).toHaveTextContent('Audit');
    expect(linkHref(audit)).toBe(`/audit/?via=ai&instance=${FAMILY}`);

    // Complete, older all loaded, nothing yet: no notes, the empty words, no newest-20 note.
    cleanup();
    servePage({ routes: { [ACTIVITY]: () => json(answer({ lines: [] })) } });
    renderPage(<AIActivity id={FAMILY} />);
    expect(await screen.findByText('No AI requests yet.')).toBeInTheDocument();
    expect(q('[data-ai-incomplete]')).toBeNull();
    expect(q('[data-ai-older]')).toBeNull();
    expect(q('[data-ai-audit]')).toBeNull();
    expect(q('[data-ai-activity]')).not.toHaveTextContent('The newest 20 requests');
  });
});
