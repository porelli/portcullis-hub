/**
 * Plan 9b Task 3: <DirHistory> (web/directory.js historyHtml): entries as
 * text, Refresh reads again, the empty and error states.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { DirHistoryEntry } from '@portcullis/api';
import { json, makeSession, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { DirHistory } from './dir-history';

const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const card = () => (
  <DirHistory
    scope={{ user: 'bob' }}
    headingId="pd-pp-hist-h"
    title="History"
    sub="Changes to bob’s account and memberships, newest first (the audit log)."
  />
);

describe('<DirHistory>', () => {
  it('entries as text, refresh, empty and error', async () => {
    let reads = 0;
    let answer: () => Response = () =>
      json([
        {
          time: '2026-12-22T09:58:00Z',
          actor: 'alice',
          action: 'group.exception',
          target: 'kids',
          detail: 'add user=bob include=true until=never reason=“</li><script>',
          result: 'refused',
          kind: 'group.exception',
          group: 'kids',
          subject: 'bob',
          include: true,
          op: 'add',
          reason: '“</li><script>',
        },
        { time: '2026-12-21T10:00:00Z', actor: 'alice', action: 'group.convert_preview', target: 'kids', result: 'ok' },
      ] satisfies DirHistoryEntry[]);
    const queries: string[] = [];
    mockApi({
      'GET /api/session': () => json(makeSession({ listener: 'people', time_zone: 'Europe/Rome' })),
      'GET /api/directory/audit': (req) => {
        reads++;
        queries.push(new URL(req.url).search);
        return answer();
      },
    });
    const { container } = renderWithSession(card());
    const h = await screen.findByRole('heading', { name: 'History' });
    expect(h.id).toBe('pd-pp-hist-h');
    const li = await waitFor(() => {
      const l = container.querySelector('ol.hist li');
      if (!l) throw new Error('no entry');
      return l;
    });
    expect(queries[0]).toBe('?user=bob');
    expect(li.textContent).toContain('22 Dec, 10:58');
    expect(li.textContent).toContain('kids: added bob by hand — ““</li><script>”');
    expect(li.textContent).toContain('refused');
    expect(li.querySelector('script')).toBeNull();
    expect(li.getAttribute('title')).toBe(
      'group.exception kids · add user=bob include=true until=never reason=“</li><script>'
    );
    expect(li.querySelector('.sr-only')?.textContent).toBe(li.getAttribute('title'));
    // The convert preview is hidden.
    expect(container.querySelectorAll('ol.hist li')).toHaveLength(1);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Refresh reads again; empty.
    answer = () => json([]);
    await userEvent.click(container.querySelector<HTMLElement>('[data-act="gp-hist-reload"]')!);
    await screen.findByText('Nothing yet.');
    expect(reads).toBe(2);

    // An error, inline.
    answer = () => new Response('not allowed: admins only', { status: 403, headers: { 'Content-Type': 'text/plain' } });
    await userEvent.click(container.querySelector<HTMLElement>('[data-act="gp-hist-reload"]')!);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe("Can't load the history: not allowed: admins only.");
  });
});
