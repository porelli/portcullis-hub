import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { EntryRow, OptionView } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { type EntriesView, PersonEntries, maskValue } from './person-entries';
import { SAMBA } from '../../test/fixtures/settings';
import { renderEditor, serveEditors } from '../../test/editor-render';
import { AXE_RULES } from '../../test/test-render';
import { IMPERSONATING, json, makeSession } from '../../../../packages/ui/test/session-fixture';

const oldTZ = process.env.TZ;
beforeEach(() => {
  // "entered, 3 Dec 2026" is the browser's day (dayDate): the browser is
  // in UTC here, whatever the runner's zone (10:00Z is 4 Dec in UTC+14).
  process.env.TZ = 'UTC';
});
afterEach(() => {
  if (oldTZ === undefined) delete process.env.TZ;
  else process.env.TZ = oldTZ;
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

const phone: OptionView = {
  key: 'phone',
  label: 'Phone number for 2FA SMS',
  type: 'string',
  scope: 'person_entered',
  admin_override: true,
  unique: true,
  default_display: '',
  effect: 'none',
};

const entry = (user: string, display: string, o: Partial<EntryRow> = {}): EntryRow => ({
  user,
  value: display,
  display,
  updated_at: '2026-12-03T10:00:00Z',
  set_by: user,
  delivered: true,
  ...o,
});

const FULL = ['+41 79 555 01 12', '+41 78 555 01 02', '+41 76 444 22 33', '+39 333 123 45 88'];
const entries: EntriesView = {
  rows: [
    entry('lea', FULL[0]!),
    entry('marco', FULL[1]!, { set_by: 'admin', updated_at: '2026-12-05T10:00:00Z' }),
    entry('ben', FULL[2]!),
    entry('anna', FULL[3]!, { delivered: false, why: 'no access', updated_at: '2026-11-01T10:00:00Z' }),
  ],
  not_set: ['tom'],
};

const BASE = '/api/instances/' + SAMBA + '/settings/entries/phone/';

function show(routes = {}, session = makeSession(), o: OptionView = phone) {
  const sent = serveEditors(routes, session);
  const onChanged = vi.fn();
  const r = renderEditor(<PersonEntries id={SAMBA} o={o} entries={entries} onChanged={onChanged} />);
  return { ...r, sent, onChanged };
}

const users = (c: Element | null) => Array.from(c ? c.querySelectorAll('[data-entry-row]') : []).map((x) => x.getAttribute('data-entry-row'));
const row = (c: HTMLElement, u: string) => c.querySelector<HTMLElement>('[data-entry-row="' + u + '"]')!;

describe('<PersonEntries>', () => {
  it('entries sections, edit saves, clear asks with the old words', async () => {
    const { container, sent, onChanged } = show({
      ['PUT ' + BASE + 'tom']: () => json(entry('tom', '+41 77 000 00 00', { set_by: 'admin' })),
      ['DELETE ' + BASE + 'lea']: () => new Response(null, { status: 204 }),
    });
    const count = await screen.findByText('3 of 4 people with access have entered one');
    expect(count).toHaveAttribute('data-entries-count');
    expect(container.querySelector('[data-entries="phone"]')).toHaveTextContent(
      'Each person enters their own value on My apps; administrators may set one for them. Values are unique: no two people can register the same one.',
    );
    const list = container.querySelector('[data-entries-list="phone"]')!;
    expect(users(list.querySelector('[data-entries-delivered]'))).toEqual(['lea', 'marco', 'ben']);
    expect(users(list.querySelector('[data-entries-stored]'))).toEqual(['anna']);
    expect(users(list.querySelector('[data-entries-notset]'))).toEqual(['tom']);
    expect(list).toHaveTextContent('Stored, not delivered');
    expect(list).toHaveTextContent('Not set');
    expect(row(container, 'lea')).toHaveTextContent('lea+41 79 *** 12entered, 3 Dec 2026');
    expect(row(container, 'marco')).toHaveTextContent('set by admin, 5 Dec 2026');
    expect(row(container, 'anna')).toHaveTextContent('+39 333 *** 88entered, 1 Nov 2026 · not delivered: no access');
    // Edit only for people with access; Clear on every stored value; Set for those without one.
    expect(within(row(container, 'lea')).getByRole('button', { name: 'Edit' })).toHaveAttribute('data-action', 'entry-edit');
    expect(row(container, 'anna').querySelector('[data-action="entry-edit"]')).toBeNull();
    expect(row(container, 'anna').querySelector('[data-action="entry-clear"]')).toHaveTextContent('Clear…');
    expect(row(container, 'tom').querySelector('[data-action="entry-edit"]')).toHaveTextContent('Set');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // The search, by person.
    const search = container.querySelector<HTMLInputElement>('[data-entry-search][data-key="phone"]')!;
    expect(search).toHaveAccessibleName('Search entered values');
    await userEvent.type(search, 'MAR');
    expect(users(list)).toEqual(['marco']);
    await userEvent.clear(search);
    await userEvent.type(search, 'zz');
    expect(list.querySelector('[data-entries-delivered]')).toHaveTextContent('No match.');
    await userEvent.clear(search);

    // Set tom's: an empty Save says so and sends nothing; then a value is PUT.
    await userEvent.click(within(row(container, 'tom')).getByRole('button', { name: 'Set' }));
    const form = row(container, 'tom').querySelector('[data-entry-edit="tom"]')!;
    const input = within(form as HTMLElement).getByLabelText<HTMLInputElement>('Phone number for 2FA SMS for tom');
    expect(input).toHaveFocus();
    expect(input.value).toBe('');
    // The old hook: data-user on Save (settings.js:840).
    expect(form.querySelector('[data-action="entry-save"]')).toHaveAttribute('data-user', 'tom');
    await userEvent.click(form.querySelector('[data-action="entry-save"]')!);
    expect(container.querySelector('[data-entry-error]')).toHaveTextContent('enter a value (Clear removes it)');
    expect(container.querySelector('[data-entry-error]')).toHaveAttribute('role', 'alert');
    expect(sent.filter((s) => s.method !== 'GET')).toEqual([]);
    await userEvent.type(input, '+41 77 000 00 00');
    await userEvent.click(form.querySelector('[data-action="entry-save"]')!);
    await act(async () => {});
    expect(sent.filter((s) => s.method !== 'GET')).toEqual([
      { method: 'PUT', path: BASE + 'tom', query: '', body: { value: '+41 77 000 00 00' } },
    ]);
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-entry-edit]')).toBeNull();
    expect(container.querySelector('[data-entry-error]')).toBeNull();

    // Cancel closes the form without a request.
    await userEvent.click(within(row(container, 'lea')).getByRole('button', { name: 'Edit' }));
    expect(container.querySelector('[data-entry-edit="lea"]')).toBeTruthy();
    await userEvent.click(container.querySelector('[data-action="entry-cancel"]')!);
    expect(container.querySelector('[data-entry-edit]')).toBeNull();

    // Clear asks with the old words; Cancel (the safe choice, focused) sends nothing.
    await userEvent.click(within(row(container, 'lea')).getByRole('button', { name: 'Clear…' }));
    let dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent("Clear lea's Phone number for 2FA SMS?");
    expect(dialog).toHaveTextContent('The app stops receiving it.');
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(within(dialog).getByRole('button', { name: 'Clear' }).className).toMatch(/bg-danger/);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(sent.filter((s) => s.method === 'DELETE')).toEqual([]);
    await userEvent.click(within(row(container, 'lea')).getByRole('button', { name: 'Clear…' }));
    dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Clear' }));
    await act(async () => {});
    expect(sent.filter((s) => s.method === 'DELETE')).toEqual([{ method: 'DELETE', path: BASE + 'lea', query: '', body: undefined }]);
    expect(onChanged).toHaveBeenCalledTimes(2);
  });

  it('a refusal shows in data-entry-error with the server words', async () => {
    const { container, onChanged } = show({
      ['PUT ' + BASE + 'lea']: () => json({ error: 'the value is already registered by another person', field: 'settings.phone.person.lea', code: 'unique' }, 409),
    });
    await screen.findByText('3 of 4 people with access have entered one');
    await userEvent.click(within(row(container, 'lea')).getByRole('button', { name: 'Edit' }));
    await userEvent.clear(screen.getByLabelText('Phone number for 2FA SMS for lea'));
    await userEvent.type(screen.getByLabelText('Phone number for 2FA SMS for lea'), '+41 78 555 01 02');
    await userEvent.click(container.querySelector('[data-action="entry-save"]')!);
    const err = await screen.findByRole('alert');
    expect(err).toHaveAttribute('data-entry-error');
    expect(err).toHaveTextContent('Refused (409): the value is already registered by another person');
    // The form stays open with what the admin typed; the entries are reloaded anyway (the old entryRequest).
    expect(container.querySelector('[data-entry-edit="lea"]')).toBeTruthy();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('a bool value: shown as on / off, edited from the stored value, false can be set', async () => {
    const twofa: OptionView = { ...phone, key: 'sms', label: 'SMS codes', type: 'bool', unique: false };
    const sent = serveEditors({
      ['PUT /api/instances/' + SAMBA + '/settings/entries/sms/lea']: () => json(entry('lea', 'off', { value: false })),
    });
    const ents: EntriesView = { rows: [entry('lea', 'on', { value: true }), entry('ben', 'off', { value: false })], not_set: [] };
    const { container } = renderEditor(<PersonEntries id={SAMBA} o={twofa} entries={ents} />);
    await screen.findByText('2 of 2 people with access have entered one');
    expect(row(container, 'lea').querySelector('[data-entry-value]')).toHaveTextContent('on');
    expect(row(container, 'ben').querySelector('[data-entry-value]')).toHaveTextContent('off');
    await userEvent.click(within(row(container, 'lea')).getByRole('button', { name: 'Edit' }));
    const sw = screen.getByRole<HTMLInputElement>('switch', { name: 'SMS codes for lea' });
    expect(sw.checked).toBe(true);
    await userEvent.click(sw);
    expect(sw.checked).toBe(false);
    await userEvent.click(sw);
    expect(sw.checked).toBe(true);
    await userEvent.click(sw);
    expect(sw.checked).toBe(false);
    await userEvent.click(container.querySelector('[data-action="entry-save"]')!);
    await act(async () => {});
    expect(sent.filter((s) => s.method === 'PUT')).toEqual([
      { method: 'PUT', path: '/api/instances/' + SAMBA + '/settings/entries/sms/lea', query: '', body: { value: false } },
    ]);
  });

  it('an enum value: shown by its label, the pick shows and is saved', async () => {
    const lang: OptionView = {
      ...phone, key: 'lang', label: 'Language', type: 'enum', unique: false,
      options: [{ value: 'en', label: 'English' }, { value: 'it', label: 'Italiano' }],
    };
    const sent = serveEditors({
      ['PUT /api/instances/' + SAMBA + '/settings/entries/lang/tom']: () => json(entry('tom', 'Italiano', { value: 'it' })),
    });
    const ents: EntriesView = { rows: [entry('lea', 'en', { value: 'en' })], not_set: ['tom'] };
    const { container } = renderEditor(<PersonEntries id={SAMBA} o={lang} entries={ents} />);
    await screen.findByText('1 of 2 people with access has entered one');
    expect(row(container, 'lea').querySelector('[data-entry-value]')).toHaveTextContent('English');
    await userEvent.click(within(row(container, 'lea')).getByRole('button', { name: 'Edit' }));
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'English' }).checked).toBe(true);
    await userEvent.click(container.querySelector('[data-action="entry-cancel"]')!);
    await userEvent.click(within(row(container, 'tom')).getByRole('button', { name: 'Set' }));
    const it = screen.getByRole<HTMLInputElement>('radio', { name: 'Italiano' });
    expect(it.checked).toBe(false);
    await userEvent.click(it);
    expect(it.checked).toBe(true);
    await userEvent.click(container.querySelector('[data-action="entry-save"]')!);
    await act(async () => {});
    expect(sent.filter((s) => s.method === 'PUT').map((s) => s.body)).toEqual([{ value: 'it' }]);
  });

  it('values are masked', async () => {
    const { container } = show();
    await screen.findByText('3 of 4 people with access have entered one');
    const html = () => document.documentElement.outerHTML;
    for (const v of FULL) expect(html()).not.toContain(v);
    // The edit form holds that one person's stored value, as the mockup draws (ruling R25); the rest stay masked.
    await userEvent.click(within(row(container, 'lea')).getByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText<HTMLInputElement>('Phone number for 2FA SMS for lea').value).toBe(FULL[0]);
    for (const v of FULL.slice(1)) expect(html()).not.toContain(v);
    await userEvent.click(container.querySelector('[data-action="entry-cancel"]')!);
    for (const v of FULL) expect(html()).not.toContain(v);
    expect(localStorage.length + sessionStorage.length).toBe(0);
    expect(window.location.href).not.toContain('555');
    // The mask: most of a value stays hidden.
    expect(maskValue('+41 79 555 01 12')).toBe('+41 79 *** 12');
    expect(maskValue('lea@example.org')).toBe('le***rg');
    expect(maskValue('12345678901')).toBe('***');
    expect(maskValue('12345678')).toBe('***');
    expect(maskValue('')).toBe('***');
  });

  it('while impersonating, Edit, Set and Clear are off with the reason; the list still reads', async () => {
    const { container } = show({}, makeSession({ impersonation: IMPERSONATING }));
    await screen.findAllByText(READ_ONLY_REASON);
    const writes = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-action^="entry-"]'));
    // Edit ×3, Set ×1, Clear… ×4.
    expect(writes.length).toBe(3 + 1 + 4);
    for (const b of writes) {
      expect(b).toBeDisabled();
      expect(b).toHaveAttribute('title', READ_ONLY_REASON);
    }
    expect(users(container)).toEqual(['lea', 'marco', 'ben', 'anna', 'tom']);
  });
});
