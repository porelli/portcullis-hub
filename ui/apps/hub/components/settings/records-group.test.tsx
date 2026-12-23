import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { ApiError, type RecordView, type SettingsPanel } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { RecordsGroup } from './records-group';
import { type Draft, body, initDraft } from '../../lib/settings/draft';
import { fieldKey } from '../../lib/settings/errors';
import { SAMBA, sambaPanel } from '../../test/fixtures/settings';
import { renderEditor, serveEditors } from '../../test/editor-render';
import { AXE_RULES } from '../../test/test-render';
import { IMPERSONATING, json, makeSession } from '../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const sharesOf = (p: SettingsPanel) => p.options.find((o) => o.key === 'shares')!;

type Seen = { d: Draft };

/** The group under a parent holding the draft (as the Settings tab does); report gets each draft. */
function Host({
  panel,
  report,
  errors,
  onFolder,
}: {
  panel: SettingsPanel;
  report: (d: Draft) => void;
  errors?: Record<string, string>;
  onFolder?: (addr: string, folder: string | null) => void;
}) {
  const [d, setD] = React.useState(() => initDraft(panel, undefined, SAMBA));
  React.useEffect(() => report(d), [report, d]);
  return (
    <RecordsGroup
      id={SAMBA}
      o={sharesOf(panel)}
      draft={d}
      dispatch={(fn) => setD((x) => fn(x))}
      errors={errors}
      onFolder={onFolder || (() => {})}
    />
  );
}

function show(panel: SettingsPanel = sambaPanel, extra: Partial<React.ComponentProps<typeof Host>> = {}, routes = {}, session = makeSession()) {
  const sent = serveEditors(routes, session);
  const seen: Seen = { d: undefined as unknown as Draft };
  const report = (d: Draft) => {
    seen.d = d;
  };
  const r = renderEditor(<Host panel={panel} report={report} {...extra} />);
  return { ...r, sent, seen };
}

const cards = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>('[data-record]'));
const ids = (c: HTMLElement) => cards(c).map((x) => x.getAttribute('data-record'));
const btn = (c: HTMLElement, action: string, id: string) =>
  c.querySelector<HTMLButtonElement>('[data-action="' + action + '"][data-id="' + id + '"]')!;

/** The Samba panel with n stored shares at max_items 16. */
function fullPanel(n: number): SettingsPanel {
  const letters = 'abcdefghijklmnop';
  const items: RecordView[] = [];
  for (let i = 0; i < n; i++) {
    const id = 's' + letters[i]!.repeat(7);
    items.push({
      id, position: i + 1, title: 'Share ' + letters[i]!.toUpperCase(), served: true, secrets: {}, mounts: {},
      values: { name: 'Share ' + letters[i]!.toUpperCase(), readers: ['family_adults'] }, group_ids: { readers: { family_adults: 3 } },
    } as RecordView);
  }
  return { ...sambaPanel, records: { shares: { rev: 'r9', items } } };
}

describe('<RecordsGroup>', () => {
  it('cards with served and not-served words', async () => {
    const { container } = show();
    await screen.findByText('Photos');
    const group = container.querySelector('[data-records="shares"]')!;
    expect(group).not.toBeNull();
    // Ruling R1: each card carries data-record and data-id.
    expect(ids(container)).toEqual(['aaaaaaaa', 'bbbbbbbb', 'oooooooo']);
    expect(cards(container).map((x) => x.getAttribute('data-id'))).toEqual(['aaaaaaaa', 'bbbbbbbb', 'oooooooo']);
    expect(cards(container).map((x) => x.querySelector('[data-record-title]')!.textContent)).toEqual([
      'Share 1 · Family photos',
      'Share 2 · Paperwork',
      'Share 3 · Old scans',
    ]);
    const [one, two, three] = cards(container);
    expect(within(one!).getByText('served')).toBeInTheDocument();
    expect(within(two!).getByText('served')).toBeInTheDocument();
    expect(within(three!).getByText('Not served: Folder is required')).toBeInTheDocument();
    expect(within(three!).queryByText('served')).toBeNull();

    // The fields are the editors, addressed <key>/<id>/<field>.
    expect(one!.querySelector('[data-opt="shares/aaaaaaaa/name"] input')).toHaveValue('Family photos');
    expect(within(one!).getByRole('textbox', { name: 'Share 1 Share name' })).toHaveValue('Family photos');
    expect(one!.querySelector('[data-opt="shares/aaaaaaaa/name"]')).toHaveTextContent('required');
    expect(one!.querySelector('[data-opt="shares/aaaaaaaa/readers"] textarea')).toHaveValue('family_adults\nfamily_kids');
    expect(one!.querySelector('[data-opt="shares/aaaaaaaa/read_only"] input[type="checkbox"]')).toBeChecked();
    expect(one!.querySelector('[data-opt="shares/aaaaaaaa/folder"] [data-folder-pick]')).toHaveTextContent('Photos (/srv/photos)');
    expect(one!.querySelector('[data-opt="shares/aaaaaaaa/folder"]')).toHaveTextContent('Mounted in smb at /shares/aaaaaaaa.');

    // ↑ ↓ Remove: real 44 px buttons; the ends are off.
    const up1 = btn(container, 'record-up', 'aaaaaaaa');
    expect(up1).toHaveAccessibleName('Move Share 1 up');
    expect(up1).toBeDisabled();
    expect(btn(container, 'record-down', 'aaaaaaaa')).toBeEnabled();
    expect(btn(container, 'record-down', 'oooooooo')).toBeDisabled();
    expect(btn(container, 'record-remove', 'bbbbbbbb')).toHaveAccessibleName('Remove Share 2');
    for (const b of within(one!).getAllByRole('button').filter((x) => x.dataset.action?.startsWith('record-'))) {
      expect(b.style.minHeight).toBe('var(--pc-touch)');
      expect(b.className).toContain('min-w-[var(--pc-touch)]');
    }
    // On the phone the actions are a row of their own.
    expect(one!.querySelector('[data-record-actions]')!.className).toContain('w-full');
    expect(one!.querySelector('[data-record-actions]')!.className).toContain('sm:w-auto');

    expect(group).toHaveTextContent('At most 16 shares.');
    expect(group).toHaveTextContent('A share is served once its required fields are set and it has Who can open it or Who can change files.');
    expect(group.querySelectorAll('em')).toHaveLength(2);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('remove shows the pending line; Undo restores it in place', async () => {
    const { container, seen } = show();
    await screen.findByText('Photos');
    await userEvent.click(btn(container, 'record-remove', 'bbbbbbbb'));
    // No confirm (notes 2.3): the removal is undoable until the save.
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(ids(container)).toEqual(['aaaaaaaa', 'oooooooo']);
    const pend = container.querySelector('[data-record-removed="bbbbbbbb"]')!;
    expect(pend).toHaveTextContent('Removed when you save: Share Paperwork (no file is deleted).');
    const undo = btn(container, 'record-undo', 'bbbbbbbb');
    expect(undo).toHaveTextContent('Undo');
    expect(pend).toContainElement(undo);
    expect(undo).toHaveFocus();
    // The positions follow the draft's order.
    expect(cards(container)[1]!.querySelector('[data-record-title]')).toHaveTextContent('Share 2 · Old scans');
    // The save body: rev and items always, and the removed id.
    const b = body(seen.d).records!.shares!;
    expect(b.rev).toBe('r1');
    expect(b.items.map((x) => x.id)).toEqual(['aaaaaaaa', 'oooooooo']);
    expect(b.remove).toEqual(['bbbbbbbb']);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    await userEvent.click(undo);
    expect(ids(container)).toEqual(['aaaaaaaa', 'bbbbbbbb', 'oooooooo']);
    expect(container.querySelector('[data-record-removed]')).toBeNull();
    expect(btn(container, 'record-remove', 'bbbbbbbb')).toHaveFocus();
    expect(body(seen.d).records).toBeUndefined();
  });

  it('add reserves a record and shows a dashed card', async () => {
    const { container, sent, seen } = show(sambaPanel, {}, {
      'POST /api/instances/samba-home/settings/records/shares': () => json({ id: 'nnnnnnnn', rev: 'r2' }),
    });
    await screen.findByText('Photos');
    const add = container.querySelector<HTMLButtonElement>('[data-action="record-add"]')!;
    expect(add).toHaveTextContent('Add share');
    expect(add.style.minHeight).toBe('var(--pc-touch)');
    await userEvent.click(add);
    const card = await waitFor(() => {
      const x = container.querySelector<HTMLElement>('[data-record="nnnnnnnn"]');
      expect(x).not.toBeNull();
      return x!;
    });
    expect(sent.filter((s) => s.method === 'POST')).toEqual([
      { method: 'POST', path: '/api/instances/samba-home/settings/records/shares', query: '', body: { rev: 'r1' } },
    ]);
    expect(card).toHaveAttribute('data-id', 'nnnnnnnn');
    expect(card).toHaveAttribute('data-new');
    expect(card.className).toContain('border-dashed');
    expect(cards(container).filter((x) => x.className.includes('border-dashed'))).toHaveLength(1);
    expect(card.querySelector('[data-record-title]')).toHaveTextContent('Share 4 · Untitled');
    expect(card).toHaveTextContent('Not served: new: fill it in and save');
    expect(card).toHaveTextContent('Give the share a name.');
    // The new card's first field has the focus.
    expect(within(card).getByRole('textbox', { name: 'Share 4 Share name' })).toHaveFocus();
    expect(add).toHaveTextContent('Add share');
    expect(add).toBeEnabled();

    // The reserved record is in the base: only an edit makes the draft change, with the new rev.
    expect(body(seen.d).records).toBeUndefined();
    await userEvent.type(within(card).getByRole('textbox', { name: 'Share 4 Share name' }), 'Scans');
    expect(card.querySelector('[data-record-title]')).toHaveTextContent('Share 4 · Scans');
    expect(card).not.toHaveTextContent('Give the share a name.');
    const b = body(seen.d).records!.shares!;
    expect(b.rev).toBe('r2');
    expect(b.items.map((x) => x.id)).toEqual(['aaaaaaaa', 'bbbbbbbb', 'oooooooo', 'nnnnnnnn']);
    expect(b.items[3]!.values).toEqual({ name: 'Scans' });
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('a refused add shows inline next to Add and adds nothing', async () => {
    const { container } = show(sambaPanel, {}, {
      'POST /api/instances/samba-home/settings/records/shares': () =>
        json({ error: 'settings changed elsewhere: reload', field: 'settings.shares', code: 'stale' }, 409),
    });
    await screen.findByText('Photos');
    await userEvent.click(container.querySelector<HTMLButtonElement>('[data-action="record-add"]')!);
    const alert = await screen.findByText('Refused (409): settings changed elsewhere: reload');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(container.querySelector('[data-records-error]')).toBe(alert);
    expect(ids(container)).toEqual(['aaaaaaaa', 'bbbbbbbb', 'oooooooo']);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('at the max, Add is disabled with At most 16 shares.', async () => {
    const { container, sent } = show(fullPanel(16));
    await waitFor(() => expect(cards(container)).toHaveLength(16));
    const add = container.querySelector<HTMLButtonElement>('[data-action="record-add"]')!;
    expect(add).toBeDisabled();
    expect(container.querySelector('[data-records="shares"]')).toHaveTextContent('At most 16 shares.');

    // A removed record stays stored until the save (the Hub counts stored
    // records on an add), so Add stays off until then.
    await userEvent.click(btn(container, 'record-remove', 'sccccccc'));
    expect(cards(container)).toHaveLength(15);
    expect(ids(container)[2]).toBe('sddddddd');
    expect(add).toBeDisabled();
    // Undo puts it back in its old place.
    await userEvent.click(btn(container, 'record-undo', 'sccccccc'));
    expect(ids(container)[2]).toBe('sccccccc');
    expect(cards(container)).toHaveLength(16);
    expect(add).toBeDisabled();
    expect(sent.filter((s) => s.method === 'POST')).toEqual([]);

    // Below the max, Add is on and the max is still said.
    cleanup();
    const { container: c2 } = show(fullPanel(15));
    await waitFor(() => expect(cards(c2)).toHaveLength(15));
    expect(c2.querySelector('[data-action="record-add"]')).toBeEnabled();
    expect(c2.querySelector('[data-records="shares"]')).toHaveTextContent('At most 16 shares.');
  });

  it('↑ ↓ move and keep focus on the moved card\'s button', async () => {
    const { container, seen } = show();
    await screen.findByText('Photos');
    await userEvent.click(btn(container, 'record-down', 'aaaaaaaa'));
    expect(ids(container)).toEqual(['bbbbbbbb', 'aaaaaaaa', 'oooooooo']);
    const down = btn(container, 'record-down', 'aaaaaaaa');
    expect(down).toHaveFocus();
    expect(down).toHaveAccessibleName('Move Share 2 down');
    expect(cards(container)[1]!.querySelector('[data-record-title]')).toHaveTextContent('Share 2 · Family photos');
    // By keyboard: Enter on the focused ↓ moves it to the end; ↓ is off there, so ↑ has the focus.
    await userEvent.keyboard('{Enter}');
    expect(ids(container)).toEqual(['bbbbbbbb', 'oooooooo', 'aaaaaaaa']);
    expect(btn(container, 'record-down', 'aaaaaaaa')).toBeDisabled();
    expect(btn(container, 'record-up', 'aaaaaaaa')).toHaveFocus();
    await userEvent.keyboard(' ');
    expect(ids(container)).toEqual(['bbbbbbbb', 'aaaaaaaa', 'oooooooo']);
    expect(btn(container, 'record-up', 'aaaaaaaa')).toHaveFocus();
    expect(body(seen.d).records!.shares!.items.map((x) => x.id)).toEqual(['bbbbbbbb', 'aaaaaaaa', 'oooooooo']);
    expect(body(seen.d).records!.shares!.rev).toBe('r1');
  });

  it('a record field refusal shows at that field; a folder choice goes to onFolder', async () => {
    const err = new ApiError('setting shares/bbbbbbbb/name: “Family photos” is taken', 409, undefined, 'settings.shares.record.bbbbbbbb.name', 'taken');
    const key = fieldKey(err, initDraft(sambaPanel, undefined, SAMBA))!;
    expect(key).toBe('shares/bbbbbbbb/name');
    const onFolder = vi.fn();
    const { container } = show(sambaPanel, { errors: { [key]: 'Refused (409): ' + err.message }, onFolder });
    await screen.findByText('Photos');
    const slot = container.querySelector('[data-err-for="shares/bbbbbbbb/name"]')!;
    expect(slot).toHaveAttribute('role', 'alert');
    expect(slot).not.toHaveAttribute('hidden');
    expect(slot).toHaveTextContent('Refused (409): setting shares/bbbbbbbb/name: “Family photos” is taken');
    expect(container.querySelector('[data-opt="shares/bbbbbbbb/name"]')).toContainElement(slot as HTMLElement);
    expect(container.querySelector('[data-err-for="shares/aaaaaaaa/name"]')).toHaveAttribute('hidden');

    const pick = container.querySelector('[data-opt="shares/aaaaaaaa/folder"]')!;
    await userEvent.click(pick.querySelector<HTMLButtonElement>('[data-action="folder-change"]')!);
    await userEvent.click(within(pick as HTMLElement).getByRole('button', { name: /Paperwork/ }));
    expect(onFolder).toHaveBeenCalledWith('shares/aaaaaaaa/folder', 'docs');
    // A folder-only field without a folder: choose one.
    const none = container.querySelector('[data-opt="shares/oooooooo/folder"]')!;
    expect(none.querySelector('[data-action="folder-change"]')).toHaveTextContent('Choose a shared folder…');
  });

  it('while impersonating, every write is off with the reason, and the group still reads', async () => {
    const { container } = show(sambaPanel, {}, {}, makeSession({ impersonation: IMPERSONATING }));
    await screen.findByText('Photos');
    await act(async () => {});
    expect(ids(container)).toEqual(['aaaaaaaa', 'bbbbbbbb', 'oooooooo']);
    const writes = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-action^="record-"]'));
    expect(writes.length).toBe(10);
    for (const b of writes) {
      expect(b).toBeDisabled();
      expect(b).toHaveAttribute('title', READ_ONLY_REASON);
    }
    for (const el of Array.from(container.querySelectorAll<HTMLInputElement>('[data-record] input, [data-record] textarea'))) {
      expect(el).toBeDisabled();
    }
    expect(container).toHaveTextContent(READ_ONLY_REASON);
  });
});
