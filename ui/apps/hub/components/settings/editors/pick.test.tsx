import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { Pick, matchItems, type PickProps } from './pick';
import { renderEditor, serveEditors } from '../../../test/editor-render';
import { AXE_RULES } from '../../../test/test-render';
import { IMPERSONATING, makeSession } from '../../../../../packages/ui/test/session-fixture';

afterEach(cleanup);

type Seen = { v: string; picked?: string }[];

function HeldPick({ seen, initial = '', ...p }: Omit<PickProps, 'value' | 'onChange'> & { seen: Seen; initial?: string }) {
  const [v, setV] = React.useState(initial);
  return (
    <Pick
      {...p}
      value={v}
      onChange={(next, picked) => {
        seen.push(picked === undefined ? { v: next } : { v: next, picked });
        setV(next);
      }}
    />
  );
}

const names = (lb: HTMLElement) => within(lb).getAllByRole('option').map((o) => o.textContent);

describe('<Pick>', () => {
  it('pickers list groups and people', async () => {
    const sent = serveEditors();
    const gs: Seen = [];
    const ps: Seen = [];
    const { container } = renderEditor(
      <>
        <HeldPick kind="group" label="Group" seen={gs} />
        <HeldPick kind="person" population label="Person" seen={ps} />
      </>
    );
    const g = await screen.findByRole<HTMLInputElement>('combobox', { name: 'Group' });
    const p = screen.getByRole<HTMLInputElement>('combobox', { name: 'Person' });
    expect(g).toHaveAttribute('data-pick', 'group');
    expect(g).not.toHaveAttribute('data-pick-population');
    expect(p).toHaveAttribute('data-pick', 'person');
    expect(p).toHaveAttribute('data-pick-population');
    expect(g).toHaveAttribute('aria-expanded', 'false');
    expect(g).toHaveAttribute('autocomplete', 'off');
    // The directory is read once a picker is used.
    expect(sent.some((s) => s.path === '/api/directory')).toBe(false);

    await userEvent.type(g, 'users_n');
    const glist = await screen.findByRole('listbox', { name: 'Group' });
    expect(g).toHaveAttribute('aria-expanded', 'true');
    expect(g).toHaveAttribute('aria-controls', glist.id);
    expect(names(glist)).toEqual(['users_nextcloud-family manual', 'users_nextcloud manual']);
    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    expect(g).toHaveAttribute('aria-activedescendant', within(glist).getAllByRole('option')[1]!.id);
    await userEvent.keyboard('{Enter}');
    expect(gs.at(-1)).toEqual({ v: 'users_nextcloud', picked: 'users_nextcloud' });
    expect(g.value).toBe('users_nextcloud');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(sent.filter((s) => s.path === '/api/directory')).toHaveLength(1);

    // A rule-based group says so; a name prefix comes before a substring; Escape closes.
    await userEvent.clear(g);
    await userEvent.type(g, 'fam');
    expect(names(await screen.findByRole('listbox', { name: 'Group' }))).toEqual([
      'family rule-based',
      'users_nextcloud-family manual',
    ]);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();

    // People: display name and email; a protected account is no member of a population.
    await userEvent.type(p, 'mar');
    const plist = await screen.findByRole('listbox', { name: 'Person' });
    expect(names(plist)).toEqual(['mrossi Marco Rossi · mrossi@example.org']);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(within(plist).getByRole('option'));
    expect(ps.at(-1)).toEqual({ v: 'mrossi', picked: 'mrossi' });
    await userEvent.clear(p);
    await userEvent.type(p, 'adm');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('without a population every person is listed; typed text is kept', async () => {
    serveEditors();
    const ps: Seen = [];
    renderEditor(<HeldPick kind="person" label="Revoke for" seen={ps} />);
    const p = await screen.findByRole<HTMLInputElement>('combobox', { name: 'Revoke for' });
    await userEvent.type(p, 'adm');
    expect(names(await screen.findByRole('listbox'))).toEqual(['admin Bootstrap · anna@example.org']);
    expect(ps.at(-1)).toEqual({ v: 'adm' });
  });

  it('a lines picker completes the caret line and leaves the other lines out', async () => {
    serveEditors();
    const gs: Seen = [];
    const { container } = renderEditor(<HeldPick kind="group" multi label="Groups" seen={gs} initial={'users_samba\n'} />);
    // A textarea is a multi-line textbox (no combobox role), with list autocompletion.
    const ta = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Groups' });
    expect(ta.tagName).toBe('TEXTAREA');
    expect(ta).toHaveAttribute('aria-autocomplete', 'list');
    expect(ta).not.toHaveAttribute('aria-expanded');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(ta);
    ta.setSelectionRange(ta.value.length, ta.value.length);
    await userEvent.type(ta, 'users_', { initialSelectionStart: ta.value.length });
    const lb = await screen.findByRole('listbox');
    expect(names(lb)).not.toContain('users_samba manual');
    expect(names(lb)).toHaveLength(7);
    await userEvent.click(within(lb).getAllByRole('option')[0]!);
    expect(ta.value).toBe('users_samba\nusers_gitea');
    expect(gs.at(-1)).toEqual({ v: 'users_samba\nusers_gitea', picked: 'users_gitea' });
  });

  it('given items replace the directory; refused ones are shown with why and are not chosen', async () => {
    const sent = serveEditors();
    const gs: Seen = [];
    renderEditor(
      <HeldPick
        kind="group"
        label="Row group"
        seen={gs}
        items={[
          { value: 'admins', disabled: true, reason: "can't grant a privileged value: an admin group" },
          { value: 'adults' },
        ]}
      />
    );
    const g = await screen.findByRole('combobox', { name: 'Row group' });
    await userEvent.type(g, 'ad');
    const lb = await screen.findByRole('listbox');
    const [refused] = within(lb).getAllByRole('option');
    expect(refused).toHaveAttribute('aria-disabled', 'true');
    expect(refused).toHaveTextContent("can't grant a privileged value: an admin group");
    // ↓ skips the refused one.
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(gs.at(-1)).toEqual({ v: 'adults', picked: 'adults' });
    expect(sent.some((s) => s.path === '/api/directory')).toBe(false);
  });

  it('a picker used directly is disabled while impersonating', async () => {
    serveEditors({}, makeSession({ impersonation: IMPERSONATING }));
    // No disabled from the caller: Pick fails closed on its own.
    renderEditor(
      <>
        <HeldPick kind="group" label="Row group" seen={[]} items={[{ value: 'adults' }]} />
        <HeldPick kind="person" multi label="People" seen={[]} />
      </>
    );
    expect(await screen.findByRole('combobox', { name: 'Row group' })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: 'People' })).toBeDisabled();
  });

  it('matchItems ranks a name prefix, another prefix, then a substring, at most 8', () => {
    const items = [
      { value: 'zed', terms: ['Annabel'] },
      { value: 'xanna' },
      { value: 'anna' },
      ...Array.from({ length: 10 }, (_, i) => ({ value: 'an' + i })),
    ];
    const got = matchItems(items, 'ann', new Set(['an1'])).map((x) => x.value);
    expect(got).toEqual(['anna', 'zed', 'xanna']);
    expect(matchItems(items, 'an', new Set())).toHaveLength(8);
  });
});
