import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, waitFor, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { AIActivity } from './ai-activity';
import { renderPage, servePage } from '../../test/instance-render';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { FAMILY } from '../../test/fixtures/instance';
import { json, makeSession } from '../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeEach(() => stubWide(true));

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);

function serve(routes = {}, session = makeSession()) {
  return servePage({ session, routes });
}

const mockActivity = {
  entries: [
    {
      time: '2026-12-23T10:00:00Z',
      user: 'alice',
      client: 'Claude Desktop',
      tool: 'get_file',
      decision: 'allowed',
    },
    {
      time: '2026-12-23T10:01:00Z',
      user: null,
      client: 'Claude Code',
      tool: 'list_files',
      decision: 'denied',
    },
    {
      time: '2026-12-23T10:02:00Z',
      user: 'bob',
      client: null,
      tool: 'read_file',
      decision: 'rate_limited',
    },
  ],
  incomplete: false,
};

describe('<AIActivity>', () => {
  it('activity: (no valid token), unknown, decision words; error inline', async () => {
    serve({ [`GET /api/ai/activity`]: () => json(mockActivity) });
    const { container } = renderPage(<AIActivity instanceId={FAMILY} />);
    await waitFor(() => expect(q('[data-ai-activity]')).toBeTruthy());

    const activity = q('[data-ai-activity]')!;

    // Check for the three rows
    const rows = activity.querySelectorAll('tbody tr');
    expect(rows.length).toBe(3);

    // First row: normal
    expect(rows[0].textContent).toContain('alice');
    expect(rows[0].textContent).toContain('Claude Desktop');
    expect(rows[0].textContent).toContain('allowed');

    // Second row: no user = "(no valid token)"
    expect(rows[1].textContent).toContain('(no valid token)');
    expect(rows[1].textContent).toContain('Claude Code');

    // Third row: no client = "unknown"
    expect(rows[2].textContent).toContain('bob');
    expect(rows[2].textContent).toContain('unknown');

    // Check help text
    expect(activity.textContent).toContain('The newest 20 requests from the gate\'s access log');

    // Check link to audit tab
    expect(q('[data-ai-older]')!.getAttribute('href')).toBe(`/audit/?via=ai&instance=${FAMILY}`);

    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('older and incomplete', async () => {
    serve({ [`GET /api/ai/activity`]: () => json({ ...mockActivity, incomplete: true }) });
    renderPage(<AIActivity instanceId={FAMILY} />);
    await waitFor(() => expect(q('[data-ai-activity]')).toBeTruthy());

    expect(q('[data-ai-incomplete]')).toBeTruthy();
    expect(q('[data-ai-incomplete]')!.textContent).toContain('incomplete');
  });

  it('activity read error shows inline', async () => {
    serve({ [`GET /api/ai/activity`]: () => ({ status: 500, body: { error: 'Failed to read activity log' } }) });
    renderPage(<AIActivity instanceId={FAMILY} />);
    await waitFor(() => expect(q('[data-ai-activity]')).toBeTruthy());

    const activity = q('[data-ai-activity]')!;
    expect(activity.querySelector('[role="alert"]')).toBeTruthy();
    expect(activity.textContent).toContain('Failed to read activity log');
  });
});
