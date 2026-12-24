/**
 * Plan 6 Task 7: <AccessTable rows> (was ssh.js accessTable()): Person,
 * Account, Host, root, sudo, Via, Certificate until and Status; the
 * stronger sign-in footnote; stacked rows below md; "Nobody.".
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { json, makeSession, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { AccessTable } from './access-table';
import { ACCESS_ROWS } from './access-table.test-rows';
import { freezeDate } from './test-helpers';

beforeEach(() => {
  freezeDate();
  stubWide(true);
  mockApi({ 'GET /api/session': () => json(makeSession()) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const FOOTNOTE =
  "“needs a stronger sign-in”: the grant's group asks for a method this person hasn't set up. Their certificate requests are refused until then.";

/** Rendered once the session (the Hub zone) has loaded. */
async function mount(rows: typeof ACCESS_ROWS) {
  const r = renderWithSession(<AccessTable rows={rows} />);
  await waitFor(() => expect(r.container.textContent).not.toBe(''));
  return r;
}

describe('<AccessTable>', () => {
  it('columns, words and the footnote', async () => {
    const { container } = await mount(ACCESS_ROWS);
    const heads = Array.from(container.querySelectorAll('thead th')).map((t) => t.textContent);
    expect(heads).toEqual(['Person', 'Account', 'Host', 'root', 'sudo', 'Via', 'Certificate until', 'Status']);
    const rows = Array.from(container.querySelectorAll('tbody tr')).map((tr) =>
      Array.from(tr.querySelectorAll('td')).map((td) => td.textContent)
    );
    expect(rows).toEqual([
      ['anna', 'anna', 'web-1', '', 'yes', 'grant web-admins', '22 Dec, 19:40', 'ok'],
      ['anna', 'deploy', 'web-1', '', '', 'grant deployers', '22 Dec, 19:40', 'ok'],
      ['bob', 'bob', 'web-1', '', '', 'grant family-ssh', '—', 'no certificate yet'],
      ['carla', 'carla', 'web-1', '', '', 'grant family-ssh', '—', 'needs a stronger sign-in'],
      ['admin', 'root', 'web-1', 'yes', 'yes', 'grant admins-root', '22 Dec, 13:02', 'ok'],
    ]);
    expect(container.querySelector('tbody tr td:nth-child(2) code')!.textContent).toBe('anna');
    const badges = Array.from(container.querySelectorAll('[data-access-status]'));
    expect(badges.map((b) => b.className.includes('bg-success'))).toEqual([true, true, false, false, true]);
    expect(badges.map((b) => b.className.includes('bg-warn'))).toEqual([false, false, true, true, false]);
    expect(container.textContent).toContain(FOOTNOTE);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('no footnote without a stronger sign-in row', async () => {
    const { container } = await mount(ACCESS_ROWS.slice(0, 1));
    expect(container.textContent).not.toContain('needs a stronger sign-in');
  });

  it('rows stack below md', async () => {
    stubWide(false);
    const { container } = await mount(ACCESS_ROWS);
    expect(container.querySelector('table')).toBeNull();
    const cards = Array.from(container.querySelectorAll('[data-access-row]')).map((c) => c.textContent);
    expect(cards[0]).toContain('anna as anna · ok');
    expect(cards[0]).toContain('web-1 · sudo · via grant web-admins · until 22 Dec, 19:40');
    expect(cards[2]).toContain('bob as bob · no certificate yet');
    expect(cards[2]).toContain('web-1 · via grant family-ssh · until —');
    expect(cards[4]).toContain('web-1 · root · sudo · via grant admins-root · until 22 Dec, 13:02');
    expect(container.textContent).toContain(FOOTNOTE);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('Nobody.', async () => {
    const { container } = await mount([]);
    expect(container.textContent).toBe('Nobody.');
  });
});
