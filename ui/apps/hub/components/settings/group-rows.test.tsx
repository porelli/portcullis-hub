import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { OptionView, SettingsPanel } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { GroupRows } from './group-rows';
import { type Draft, body, initDraft } from '../../lib/settings/draft';
import { fieldKey } from '../../lib/settings/errors';
import { SAMBA, sambaPanel } from '../../test/fixtures/settings';
import { renderEditor, serveEditors } from '../../test/editor-render';
import { AXE_RULES } from '../../test/test-render';
import { IMPERSONATING, makeSession } from '../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
});

const GiB = 2 ** 30;

function Host({
  panel,
  k,
  report,
  errors,
  onInvalid,
}: {
  panel: SettingsPanel;
  k: string;
  report: (d: Draft) => void;
  errors?: (d: Draft) => Record<string, string>;
  onInvalid?: (key: string, msg: string | null) => void;
}) {
  const [d, setD] = React.useState(() => initDraft(panel, undefined, SAMBA));
  React.useEffect(() => report(d), [report, d]);
  return (
    <GroupRows
      o={d.panel.options.find((o) => o.key === k)!}
      draft={d}
      dispatch={(fn) => setD((x) => fn(x))}
      errors={errors ? errors(d) : undefined}
      onInvalid={onInvalid}
    />
  );
}

type Extra = { errors?: (d: Draft) => Record<string, string>; invalid?: Record<string, string | null> };

async function show(panel: SettingsPanel = sambaPanel, k = 'quota', extra: Extra = {}, session = makeSession()) {
  const sent = serveEditors({}, session);
  const seen: { d?: Draft } = {};
  const report = (d: Draft) => {
    seen.d = d;
  };
  const inv = extra.invalid;
  const onInvalid = inv
    ? (key: string, msg: string | null) => {
        inv[key] = msg;
      }
    : undefined;
  const r = renderEditor(<Host panel={panel} k={k} report={report} errors={extra.errors} onInvalid={onInvalid} />);
  await r.findByText('Everyone else with access').catch(() => undefined);
  await act(async () => {});
  return { ...r, sent, seen };
}

const groups = (c: HTMLElement) =>
  Array.from(c.querySelectorAll<HTMLInputElement>('[data-rows] [data-row] input[data-row-group]')).map((x) => x.value);
const ranks = (c: HTMLElement) => Array.from(c.querySelectorAll('[data-rows] [data-row] [data-rank]')).map((x) => x.textContent);
const rowOf = (c: HTMLElement, g: string) =>
  Array.from(c.querySelectorAll<HTMLElement>('[data-rows] [data-row]')).find((li) => li.querySelector<HTMLInputElement>('input[data-row-group]')!.value === g)!;
const btn = (li: HTMLElement, action: string) => li.querySelector<HTMLButtonElement>('[data-action="' + action + '"]')!;

describe('<GroupRows>', () => {
  it('rows move by keyboard and buttons; ranks follow', async () => {
    const { container, seen } = await show();
    const list = container.querySelector('[data-rows="quota"]')!;
    expect(list.tagName).toBe('OL');
    expect(container).toHaveTextContent('Order matters: the first group a person is in gives their value. Drag the handles or use ▲ ▼.');
    expect(groups(container)).toEqual(['family_adults', 'family_kids', 'guests']);
    expect(ranks(container)).toEqual(['1.', '2.', '3.']);
    const first = rowOf(container, 'family_adults');
    expect(first.getAttribute('data-row')).toBe(first.getAttribute('data-uid'));
    expect(first.querySelector('[data-handle]')).toHaveAttribute('draggable', 'true');
    expect(first.querySelector('[data-row-group="quota"]')).toHaveAttribute('data-pick', 'group');
    expect(first.querySelector('[data-ed="quota"][data-where="row"]')).toBeTruthy();
    expect(btn(first, 'row-up')).toBeDisabled();
    expect(btn(first, 'row-up')).toHaveAccessibleName('Move family_adults up');
    expect(btn(first, 'row-remove')).toHaveAccessibleName('Remove the row for family_adults');
    // "Everyone else with access" is the list's last line.
    expect(list.lastElementChild).toHaveTextContent('Everyone else with access');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // A button: ▼ moves the row down; the focus stays on it.
    await userEvent.click(btn(first, 'row-down'));
    expect(groups(container)).toEqual(['family_kids', 'family_adults', 'guests']);
    expect(ranks(container)).toEqual(['1.', '2.', '3.']);
    expect(btn(rowOf(container, 'family_adults'), 'row-down')).toHaveFocus();

    // The keyboard: Enter on ▲ of the last row; at the top ▲ is off, the focus goes to ▼.
    btn(rowOf(container, 'guests'), 'row-up').focus();
    await userEvent.keyboard('{Enter}');
    expect(groups(container)).toEqual(['family_kids', 'guests', 'family_adults']);
    await userEvent.keyboard('{Enter}');
    expect(groups(container)).toEqual(['guests', 'family_kids', 'family_adults']);
    expect(btn(rowOf(container, 'guests'), 'row-up')).toBeDisabled();
    expect(btn(rowOf(container, 'guests'), 'row-down')).toHaveFocus();

    // A drag by the grip onto another row's upper half puts it before.
    const adults = rowOf(container, 'family_adults');
    fireEvent.dragStart(adults.querySelector('[data-handle]')!);
    fireEvent.dragOver(rowOf(container, 'guests'), { clientY: -1 });
    fireEvent.drop(rowOf(container, 'guests'), { clientY: -1 });
    expect(groups(container)).toEqual(['family_adults', 'guests', 'family_kids']);
    expect(ranks(container)).toEqual(['1.', '2.', '3.']);
    expect(body(seen.d!).person!.quota!.rows.map((r) => [r.group, r.value, r.group_id])).toEqual([
      ['family_adults', 200 * GiB, 3],
      ['guests', 5 * GiB, 9],
      ['family_kids', 50 * GiB, 4],
    ]);

    // Remove, then Add group: the new row asks for a group and takes the focus.
    await userEvent.click(btn(rowOf(container, 'guests'), 'row-remove'));
    expect(groups(container)).toEqual(['family_adults', 'family_kids']);
    const add = container.querySelector<HTMLButtonElement>('[data-action="row-add"]')!;
    expect(add).toHaveTextContent('Add group');
    await userEvent.click(add);
    expect(groups(container)).toEqual(['family_adults', 'family_kids', '']);
    const added = rowOf(container, '');
    expect(added.querySelector('input[data-row-group]')).toHaveFocus();
    expect(within(added).getByRole('alert')).toHaveTextContent('choose a group');
    // A new row starts with the "everyone else" value.
    expect(seen.d!.groups.quota!.at(-1)!.value).toBe(10 * GiB);
    await userEvent.type(added.querySelector('input[data-row-group]')!, 'ops');
    await userEvent.tab();
    expect(within(rowOf(container, 'ops')).queryByRole('alert')).toBeNull();
    expect(body(seen.d!).person!.quota!.rows.at(-1)).toEqual({ group: 'ops', value: 10 * GiB });
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('stale group error under the row', async () => {
    const invalid: Record<string, string | null> = {};
    const { container } = await show(sambaPanel, 'quota', { invalid });
    const guests = rowOf(container, 'guests');
    expect(within(guests).getByRole('alert')).toHaveTextContent(
      'group guests is no longer in the directory: choose another or remove the row',
    );
    // The others have none.
    expect(within(rowOf(container, 'family_adults')).queryByRole('alert')).toBeNull();
    // It's reported at once (it blocks the save, as the old rowErrors did), and goes with the row.
    const savedKey = 'quota\u0000' + guests.getAttribute('data-uid') + '\u0000saved';
    expect(invalid[savedKey]).toBe('group guests is no longer in the directory: choose another or remove the row');
    expect(Object.entries(invalid).filter(([, m]) => m)).toHaveLength(1);
    await userEvent.click(btn(guests, 'row-remove'));
    expect(invalid[savedKey]).toBeNull();
    // A typed group is judged once it's complete, not on each keystroke.
    await userEvent.click(container.querySelector('[data-action="row-add"]')!);
    const input = rowOf(container, '').querySelector<HTMLInputElement>('input[data-row-group]')!;
    await userEvent.type(input, 'nope');
    expect(within(rowOf(container, 'nope')).queryByRole('alert')).toBeNull();
    await userEvent.tab();
    expect(within(rowOf(container, 'nope')).getByRole('alert')).toHaveTextContent('no group of that name in the directory');
    expect(Object.values(invalid)).toContain('no group of that name in the directory');
    // Another case is the directory's group (its name is taken), and it already has a row.
    await userEvent.clear(input);
    await userEvent.type(input, 'FAMILY_KIDS');
    await userEvent.tab();
    expect(input.value).toBe('family_kids');
    expect(within(input.closest('[data-row]') as HTMLElement).getByRole('alert')).toHaveTextContent('already has a row');
  });

  it('privileged refusal shows data-refused-group', async () => {
    const quota = sambaPanel.options.find((o) => o.key === 'quota')!;
    const priv: OptionView = {
      ...quota,
      privileged: true,
      group_choices: [
        { name: 'family_adults', disabled: false },
        { name: 'family_kids', disabled: true, reason: 'has members without a security key' },
        { name: 'guests', disabled: false },
      ],
    };
    const panel: SettingsPanel = { ...sambaPanel, options: sambaPanel.options.map((o) => (o.key === 'quota' ? priv : o)) };
    const refusal = { field: 'settings.quota.group.guests' };
    const invalid: Record<string, string | null> = {};
    const { container, seen } = await show(panel, 'quota', {
      invalid,
      errors: (d) => ({ [fieldKey(refusal, d)!]: "Can't grant a privileged value: guests — has members without a security key" }),
    });
    // The refused saved row is reported at once too.
    const kidsKey = 'quota\u0000' + rowOf(container, 'family_kids').getAttribute('data-uid') + '\u0000saved';
    expect(invalid[kidsKey]).toBe("can't grant a privileged value: has members without a security key");
    const refused = container.querySelector('[data-refused-group="family_kids"]')!;
    expect(refused).toHaveTextContent('family_kids — has members without a security key');
    expect(refused.closest('div')).toHaveTextContent("Can't grant a privileged value:");
    expect(container.querySelector('[data-refused-group="family_adults"]')).toBeNull();
    // The refused group's row says why at once; the server's refusal shows at its row.
    expect(within(rowOf(container, 'family_kids')).getByRole('alert')).toHaveTextContent(
      "can't grant a privileged value: has members without a security key",
    );
    expect(within(rowOf(container, 'guests')).getByRole('alert')).toHaveTextContent(
      "Can't grant a privileged value: guests — has members without a security key",
    );

    // The resolve choice: the template's rule is '' with "(template)".
    const resolve = container.querySelector<HTMLSelectElement>('[data-resolve][data-key="quota"]')!;
    expect(resolve).toHaveAccessibleName('When someone is in several groups:');
    expect(Array.from(resolve.options).map((x) => [x.value, x.text])).toEqual([
      ['', 'the largest value (template)'],
      ['priority', 'the first matching group (priority)'],
    ]);
    expect(resolve.value).toBe('priority');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    await userEvent.selectOptions(resolve, '');
    expect(seen.d!.person.quota!.resolve).toBe('');
    // Not the priority rule: no grip, rank or ▲ ▼, and no "Order matters".
    expect(container.querySelector('[data-handle]')).toBeNull();
    expect(container.querySelector('[data-action="row-up"]')).toBeNull();
    expect(container).not.toHaveTextContent('Order matters');
    expect(container.querySelector('[data-resolve]')).toHaveFocus();
  });

  it('a group-scope option: rows without a default or resolve; none yet says so', async () => {
    const { container } = await show(sambaPanel, 'tm_quota');
    expect(groups(container)).toEqual(['family_adults']);
    expect(container).not.toHaveTextContent('Everyone else with access');
    expect(container.querySelector('[data-resolve]')).toBeNull();
    await userEvent.click(btn(rowOf(container, 'family_adults'), 'row-remove'));
    expect(container).toHaveTextContent('No group has a value yet.');
  });

  it('while impersonating, every row write is off with the reason', async () => {
    const { container } = await show(sambaPanel, 'quota', {}, makeSession({ impersonation: IMPERSONATING }));
    await screen.findAllByText(READ_ONLY_REASON);
    const writes = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-action^="row-"]'));
    expect(writes.length).toBe(3 * 3 + 1);
    for (const b of writes) {
      expect(b).toBeDisabled();
      expect(b).toHaveAttribute('title', READ_ONLY_REASON);
    }
    for (const el of Array.from(container.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-rows] input, [data-resolve]'))) {
      expect(el).toBeDisabled();
    }
    expect(container.querySelector('[data-handle]')).toHaveAttribute('draggable', 'false');
  });
});
