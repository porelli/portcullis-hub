/**
 * Plan 7d Task 5: <QuotaRows> (mailbox size per group as per-row records,
 * ruling 2: an unordered list): one row per saved quota in the server's
 * order, ✕ with Undo (the id kept), Everyone else's default, Add a group
 * stopping at bounds.quota_rows.max, no rank / grip / reorder control, and
 * each row's errors under it.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { QuotaRows, MAX_TEXT } from './quota-rows';
import { draftOf, newQuotaRow, type QuotaDraft } from '../../../lib/hub-settings/mail/body';
import { AXE_RULES } from '../../../test/test-render';
import { mailPanelView } from '../../../test/fixtures/mail-settings';
import { json, makeSession, mockApi, renderWithSession } from '../../../../../packages/ui/test/session-fixture';

// A signed-in admin (Add a group is a write).
beforeEach(() => {
  mockApi({ 'GET /api/session': () => json(makeSession()) });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
/** Rendered once the session has loaded (Add a group no longer says it is read-only). */
async function render(ui: React.ReactElement) {
  const r = renderWithSession(ui);
  await waitFor(() => expect(addButton()).not.toHaveAttribute('aria-describedby'));
  return r;
}
const addButton = () => screen.getByRole('button', { name: 'Add a group' });

const BOUNDS = mailPanelView().bounds;

function Harness({
  initial,
  errors = {},
  spy,
  groupNames,
}: {
  initial: QuotaDraft[];
  errors?: Record<string, string>;
  spy?: (rows: QuotaDraft[]) => void;
  groupNames?: string[];
}) {
  const [rows, setRows] = React.useState(initial);
  const [def, setDef] = React.useState('10');
  return (
    <div>
      <span id="q-label">Mailbox size per group</span>
      <QuotaRows
        rows={rows}
        defaultGib={def}
        bounds={BOUNDS}
        labelledBy="q-label"
        errors={errors}
        groupNames={groupNames}
        onChange={(r) => {
          setRows(r);
          spy?.(r);
        }}
        onDefaultChange={setDef}
      />
    </div>
  );
}

const items = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>('[data-row]'));

describe('<QuotaRows>', () => {
  it('rows remove with undo, add stops at 100, no reorder control; the 20 GiB row reads 20', async () => {
    const spy = vi.fn();
    const rows = draftOf(mailPanelView()).quotas;
    const { container } = await render(<Harness initial={rows} spy={spy} groupNames={['team_b', 'family<x>']} />);
    const list = container.querySelector<HTMLElement>('[data-mail-quotas]')!;
    expect(list).toHaveAttribute('id', 'mail-quotas');
    expect(list.tagName).toBe('UL');
    expect(list).toHaveAttribute('aria-labelledby', 'q-label');
    // The server's order, team_b = 20.
    const [first, second] = items(list);
    expect(within(first!).getByRole('combobox', { name: 'Group' })).toHaveValue('team_b');
    expect(within(first!).getByRole('spinbutton', { name: 'Size in GiB' })).toHaveValue(20);
    expect(within(second!).getByRole('combobox', { name: 'Group' })).toHaveValue('family');
    // The directory's names as a datalist (text, never markup).
    const dl = container.querySelector('datalist')!;
    expect(Array.from(dl.querySelectorAll('option')).map((o) => o.value)).toEqual(['team_b', 'family<x>']);
    // No rank, grip or reorder control.
    expect(screen.queryByRole('button', { name: /\b(move|up|down|reorder|drag)\b/i })).toBeNull();
    expect(container.querySelector('[data-rank], .rk, .hd')).toBeNull();
    // Everyone else, the default.
    const def = container.querySelector<HTMLElement>('[data-mail-quota-default]')!;
    expect(def).toHaveTextContent('Everyone else');
    expect(within(def).getByRole('spinbutton', { name: 'Everyone else, in GiB' })).toHaveValue(10);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // ✕ then Undo: the row comes back in its place with its id.
    await userEvent.click(within(first!).getByRole('button', { name: 'Remove' }));
    expect(spy).toHaveBeenLastCalledWith([rows[1]]);
    const undo = within(list).getByRole('button', { name: 'Undo' });
    expect(items(list)[0]).toHaveAttribute('data-row-removed', 'q-1');
    expect(items(list)[0]).toHaveTextContent('team_b');
    await userEvent.click(undo);
    expect(spy).toHaveBeenLastCalledWith(rows);
    expect(within(list).queryByRole('button', { name: 'Undo' })).toBeNull();

    // The Undo lasts until the next edit.
    await userEvent.click(within(items(list)[1]!).getByRole('button', { name: 'Remove' }));
    expect(within(list).getByRole('button', { name: 'Undo' })).toBeTruthy();
    await userEvent.type(within(items(list)[0]!).getByRole('combobox', { name: 'Group' }), 'x');
    expect(within(list).queryByRole('button', { name: 'Undo' })).toBeNull();

    // Add a group: a new, empty row (no id), its group focused.
    await userEvent.click(addButton());
    const added = spy.mock.lastCall![0] as QuotaDraft[];
    expect(added.at(-1)).toEqual({ key: 'n-1', group: '', gib: '' });
    expect(within(items(list).at(-1)!).getByRole('combobox', { name: 'Group' })).toHaveFocus();
    cleanup();

    // Add stops at bounds.quota_rows.max (100).
    const hundred: QuotaDraft[] = [];
    for (let i = 0; i < 100; i++) hundred.push({ ...newQuotaRow(hundred), group: 'g' + i, gib: '1' });
    await render(<Harness initial={hundred} />);
    expect(addButton()).toBeDisabled();
    expect(screen.getByText(MAX_TEXT(100))).toBeTruthy();
    expect(MAX_TEXT(100)).toBe('At most 100 groups.');
  });

  it("each row's errors under it", async () => {
    const rows = draftOf(mailPanelView()).quotas;
    const { container } = await render(
      <Harness
        initial={rows}
        errors={{
          'quotas.record.q-2.group': 'no group "family"',
          'quotas.record.q-1.bytes': '1 to 1024 GiB.',
          quota_default_bytes: '1 to 1024 GiB.',
        }}
      />
    );
    const [first, second] = items(container);
    const g2 = within(second!).getByRole('textbox', { name: 'Group' });
    const e2 = within(second!).getByRole('alert');
    expect(e2).toHaveTextContent('no group "family"');
    expect(g2).toHaveAttribute('aria-invalid', 'true');
    expect(g2.getAttribute('aria-errormessage')).toBe(e2.id);
    expect(within(first!).getByRole('alert')).toHaveTextContent('1 to 1024 GiB.');
    expect(within(first!).getByRole('spinbutton', { name: 'Size in GiB' })).toHaveAttribute('aria-invalid', 'true');
    const def = container.querySelector<HTMLElement>('[data-mail-quota-default]')!;
    expect(within(def).getByRole('alert')).toHaveTextContent('1 to 1024 GiB.');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
