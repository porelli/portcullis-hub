/**
 * Plan 8 Task 5: <AuditTable> (was directory.js auditEntryRow and
 * auditAccessRow): audit entries and AI requests, every value as text,
 * and the phone cards as drawn in audit.html.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { freezeDate } from '../ssh/test-helpers';
import { AuditTable } from './audit-table';
import { ENTRIES, line, serveAudit } from './test-fixtures';

beforeEach(() => {
  freezeDate();
  serveAudit(() => {
    throw new Error('the table never reads');
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const HOSTILE = '<img src=x>';

const ACCESS_ITEMS = [
  line(),
  ENTRIES[1]!,
  line({ time: '2026-12-22T11:39:00Z', instance: 'paperless', tool: 'documents_delete', resource: 'paperless', decision: 'deny:read-only tools' }),
  line({
    time: '2026-12-22T11:38:00Z',
    user: '',
    client: 'unknown',
    instance: '',
    tool: '',
    method: 'tools/list',
    resource: 'immich',
    decision: 'deny:no token',
  }),
  line({
    time: '2026-12-22T11:30:00Z',
    user: 'admin',
    client: 'claude-code',
    instance: '',
    tool: HOSTILE,
    resource: 'immich',
    decision: 'allow',
    upstream_status: 502,
  }),
];

const cells = (tr: Element) => Array.from(tr.querySelectorAll('td')).map((t) => t.textContent);

async function mount(ui: React.ReactElement) {
  const r = renderWithSession(ui);
  await waitFor(() => expect(document.querySelector('[data-audit-table]')).toBeTruthy());
  return r;
}

describe('<AuditTable>', () => {
  it('entries and AI requests as text', async () => {
    stubWide(true);
    const r = await mount(<AuditTable items={ACCESS_ITEMS} filter="access" accessState="ok" />);
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Time',
      'Who (client)',
      'Action or AI request',
      'Target or resource',
      'Result or decision',
    ]);
    const rows = Array.from(r.container.querySelectorAll('tbody tr'));
    expect(rows.map((tr) => tr.getAttribute('data-audit-source'))).toEqual(['access', 'audit', 'access', 'access', 'access']);

    // An AI request: the user, the grey "AI request" tag and the client; what, "<via> · <method>", the decision.
    expect(cells(rows[0]!)).toEqual([
      '22 Dec, 11:43',
      'annaAI requestclaude-desktop',
      'nextcloud__files_deletemcp-gate · tools/call',
      'nextcloud-family',
      'waiting for confirmation',
    ]);
    expect(within(rows[0] as HTMLElement).getByText('AI request').className).toContain('bg-surface-2');
    expect(within(rows[0] as HTMLElement).getByText('nextcloud__files_delete').tagName).toBe('CODE');
    // A via-AI change: the blue tag with the bot icon, the client in mono, the actor a link to their page.
    expect(cells(rows[1]!)).toEqual(['22 Dec, 11:41', 'annavia AIclaude-desktop', 'group.add_memberadded bob', 'family', 'ok']);
    const via = within(rows[1] as HTMLElement).getByText('via AI');
    expect(via.className).toContain('bg-info');
    expect(via.querySelector('svg')).toBeTruthy();
    expect(within(rows[1] as HTMLElement).getByText('claude-desktop').tagName).toBe('CODE');
    expect(within(rows[1] as HTMLElement).getByRole('link', { name: 'anna' }).getAttribute('href')).toBe(
      'https://people.example.org/people/?name=anna'
    );
    expect(cells(rows[2]!)[4]).toBe('denied: read-only tools');
    expect(cells(rows[3]!)).toEqual([
      '22 Dec, 11:38',
      '(no valid token)AI requestunknown',
      'tools/listmcp-gate · tools/list',
      'immich',
      'denied: no token',
    ]);
    // A hostile tool name is text, and the app's answer is under the decision.
    expect(cells(rows[4]!)[2]).toBe(`${HOSTILE}mcp-gate · tools/call`);
    expect(cells(rows[4]!)[4]).toBe('allowedapp answered 502');
    expect(r.container.querySelector('img')).toBeNull();
    // No row actions: the log is read-only.
    expect(r.container.querySelectorAll('tbody button')).toHaveLength(0);
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // Every change: the plain columns, the result badges with the error under them.
    const p = await mount(<AuditTable items={ENTRIES} filter="all" />);
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Time', 'Who', 'Action', 'Target', 'Result']);
    const plain = Array.from(p.container.querySelectorAll('tbody tr'));
    expect(cells(plain[0]!)).toEqual(['22 Dec, 11:44', 'admin', 'instance.enableimmich enabled', 'immich', 'ok']);
    expect(cells(plain[2]!)).toEqual([
      '22 Dec, 11:22',
      'carla',
      'user.password',
      'carla',
      'refusednot while you are signed in as someone else: Stop first',
    ]);
    expect(within(plain[0] as HTMLElement).getByText('ok').className).toContain('bg-success');
    expect(within(plain[2] as HTMLElement).getByText('refused').className).toContain('bg-warn');
    expect(within(plain[3] as HTMLElement).getByText('error').className).toContain('bg-danger');
    expect((await axe(p.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // The access log unreadable: the plain columns even with the access filter.
    await mount(<AuditTable items={[ENTRIES[1]!]} filter="access" accessState="unavailable" />);
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Time', 'Who', 'Action', 'Target', 'Result']);
  });

  it('phone cards', async () => {
    stubWide(false);
    const r = await mount(<AuditTable items={[...ENTRIES, ...ACCESS_ITEMS]} filter="access" accessState="ok" />);
    expect(r.container.querySelector('table')).toBeNull();
    const cards = Array.from(r.container.querySelectorAll<HTMLElement>('[data-audit-card]'));
    expect(cards).toHaveLength(9);
    const lines = (c: HTMLElement) => Array.from(c.querySelectorAll('[data-audit-line]')).map((l) => l.textContent);
    // As drawn: "instance.enable · ok / 22 Dec, 11:44 · admin / immich · immich enabled".
    expect(lines(cards[0]!)).toEqual(['instance.enableok', '22 Dec, 11:44 · admin', 'immich · immich enabled']);
    expect(lines(cards[1]!)).toEqual(['group.add_memberok', '22 Dec, 11:41 · anna · via AIclaude-desktop', 'family · added bob']);
    expect(lines(cards[2]!)).toEqual([
      'user.passwordrefused',
      '22 Dec, 11:22 · carla',
      'carla',
      'not while you are signed in as someone else: Stop first',
    ]);
    // An AI request card: the bot mark, the decision, then who and where, with the blue left border.
    const ai = cards[4]!;
    expect(ai.closest('[data-audit-source]')!.getAttribute('data-audit-source')).toBe('access');
    expect(cards[0]!.closest('[data-audit-source]')!.getAttribute('data-audit-source')).toBe('audit');
    expect(ai.className).toContain('border-l-info');
    expect(lines(ai)).toEqual([
      'nextcloud__files_delete',
      'waiting for confirmation',
      '22 Dec, 11:43 · anna · claude-desktop · AI request',
      'mcp-gate · tools/call · nextcloud-family',
    ]);
    expect(lines(cards[7]!)[2]).toBe('22 Dec, 11:38 · (no valid token) · unknown · AI request');
    expect(lines(cards[8]!)).toEqual([HOSTILE, 'allowed', '22 Dec, 11:30 · admin · claude-code · AI request', 'mcp-gate · tools/call · immich · app answered 502']);
    expect(cards[0]!.className).not.toContain('border-l-info');
    expect(r.container.querySelector('img')).toBeNull();
    expect(r.container.querySelectorAll('button')).toHaveLength(0);
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);
  });
});
