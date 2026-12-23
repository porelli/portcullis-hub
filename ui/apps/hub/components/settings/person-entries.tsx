'use client';

/**
 * <PersonEntries id o entries onChanged>: a person_entered option's stored
 * values (spec call 32; the old settings.js enteredHtml), inside
 * data-entries="<key>":
 *
 * - the count line (data-entries-count): "3 of 4 people with access have
 *   entered one", and a search (data-entry-search) over the list
 *   (data-entries-list) by person;
 * - the delivered values (data-entries-delivered), "Stored, not delivered"
 *   (data-entries-stored, with why) and "Not set" (data-entries-notset);
 * - each row (data-entry-row, data-user): the person, the value masked
 *   (a text or number value masked, as the mockup draws; a bool or enum
 *   by its word: person_entered values are never secrets, settings.go),
 *   "entered, 3 Dec 2026" or "set by <admin>, …", and *Edit* (entry-edit;
 *   *Set* on a person without one; only with the template's
 *   admin_override, and only for people in the population) and *Clear…*
 *   (entry-clear, with the old confirm);
 * - the edit form (data-entry-edit): the option's editor holding that
 *   person's stored value (ruling R25, the mockup), Save / Cancel
 *   (entry-save with data-user / entry-cancel); Save PUTs
 *   …/settings/entries/<key>/<user> {value}, Clear DELETEs it;
 * - a refusal in data-entry-error.
 *
 * These go straight to the entries API, never through the draft; after
 * one, whether it worked or not, onChanged() reloads the panel's entries
 * (the draft is kept), as the old entryRequest did.
 */
import * as React from 'react';
import { api, unwrap, type ApiError, type EntryRow, type OptionView, type SettingsPanel } from '@portcullis/api';
import { Button, Input, confirm, toast } from '@portcullis/ui';
import { dayDate } from '../../lib/instance/format';
import { refusalText } from '../../lib/settings/errors';
import { choiceLabel, display, plural } from '../../lib/settings/values';
import { Editor } from './editors/editor';

export type EntriesView = SettingsPanel['entries'][string];

export interface PersonEntriesProps {
  /** The instance id. */
  id: string;
  o: OptionView;
  /** The panel's entries of o (none: nobody). */
  entries?: EntriesView;
  /** A value was saved or cleared: reload the panel's entries. */
  onChanged?: () => void;
}

/**
 * A text value as the list shows it: never whole, and mostly hidden. A
 * value of five or more words keeps its first two and its last ("+41 79
 * *** 12", the mockup's phone numbers); one of twelve or more characters
 * its first two and last two ("le***rg": at most a third of it); anything
 * shorter is "***".
 */
export function maskValue(display: string): string {
  const t = String(display == null ? '' : display).trim();
  const words = t.split(/\s+/);
  if (words.length >= 5) return words.slice(0, 2).join(' ') + ' *** ' + words[words.length - 1];
  if (t.length >= 12) return t.slice(0, 2) + '***' + t.slice(-2);
  return '***';
}

/** What the list shows of a stored value: a bool or enum by its word, anything else masked. */
function shownValue(o: OptionView, r: EntryRow): string {
  if (o.type === 'bool') return display(o, r.value);
  if (o.type === 'enum') return choiceLabel(o, r.value);
  return maskValue(r.display);
}

const ROWS = 'flex flex-col divide-y divide-border';
const ROW = 'flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2';
const SUB = 'border-t border-border px-3 py-1 text-xs font-medium uppercase tracking-wide text-text-muted';

export function PersonEntries({ id, o, entries, onChanged }: PersonEntriesProps) {
  const [q, setQ] = React.useState('');
  const [edit, setEdit] = React.useState<string | null>(null);
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  // The form's value (the editors are controlled: a bool or enum shows only
  // what it is given) and why the typed text is no value ('' for none);
  // emptied when the form closes.
  const [value, setValue] = React.useState<unknown>(null);
  const [bad, setBad] = React.useState('');
  const root = React.useRef<HTMLDivElement>(null);
  const focusEdit = React.useRef<string | null>(null);
  const live = React.useRef(true);

  React.useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  React.useEffect(() => {
    const u = focusEdit.current;
    if (!u || !root.current) return;
    focusEdit.current = null;
    root.current.querySelector<HTMLElement>('[data-entry-edit="' + CSS.escape(u) + '"] input, [data-entry-edit="' + CSS.escape(u) + '"] select, [data-entry-edit="' + CSS.escape(u) + '"] textarea')?.focus();
  });

  const label = o.label || o.key;
  const rows = (entries && entries.rows) || [];
  const notSet = (entries && entries.not_set) || [];
  const delivered = rows.filter((r) => r.delivered);
  const stored = rows.filter((r) => !r.delivered);
  const total = delivered.length + notSet.length;
  const needle = q.trim().toLowerCase();
  const match = (user: string) => !needle || user.toLowerCase().includes(needle);

  const open = (user: string, stored: unknown) => {
    setValue(stored === undefined ? null : stored);
    setBad('');
    setError('');
    focusEdit.current = user;
    setEdit(user);
  };
  const close = () => {
    setValue(null);
    setBad('');
    setError('');
    setEdit(null);
  };
  const path = (user: string) => ({ params: { path: { id, key: o.key, user } } });

  /** Sets (v given) or clears user's value. */
  const request = async (user: string, v?: unknown) => {
    setBusy(true);
    setError('');
    try {
      if (v === undefined) {
        await unwrap<void>(await api.DELETE('/api/instances/{id}/settings/entries/{key}/{user}', path(user)));
      } else {
        await unwrap<EntryRow>(await api.PUT('/api/instances/{id}/settings/entries/{key}/{user}', { ...path(user), body: { value: v } }));
      }
      if (!live.current) return;
      close();
      toast.success(v === undefined ? 'Value cleared' : 'Value saved');
    } catch (err) {
      if (live.current) setError(refusalText(err as ApiError));
    } finally {
      if (live.current) {
        setBusy(false);
        onChanged?.();
      }
    }
  };
  const save = (user: string) => {
    if (bad || value === null || value === undefined) {
      setError(bad || 'enter a value (Clear removes it)');
      return;
    }
    void request(user, value);
  };
  const clear = async (user: string) => {
    const ok = await confirm({
      title: 'Clear ' + user + "'s " + label + '?',
      body: 'The app stops receiving it.',
      confirmLabel: 'Clear',
      danger: true,
    });
    if (ok) await request(user, undefined);
  };

  const form = (user: string) => (
    <span data-entry-edit={user} className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
      <Editor
        o={o}
        where="entry"
        value={value}
        label={label + ' for ' + user}
        onChange={(r) => {
          if (r.error !== undefined) {
            setBad(r.error);
            return;
          }
          setBad('');
          setValue(r.empty ? null : r.value);
        }}
        className="block min-w-0 flex-1"
      />
      <Button write type="button" size="sm" data-action="entry-save" data-key={o.key} data-user={user} disabled={busy} onClick={() => save(user)}>
        Save
      </Button>
      <Button type="button" variant="outline" size="sm" data-action="entry-cancel" data-key={o.key} onClick={close}>
        Cancel
      </Button>
    </span>
  );
  const editBtn = (user: string, text: string, stored: unknown) => (
    <Button write type="button" variant="ghost" size="sm" data-action="entry-edit" data-key={o.key} data-user={user} onClick={() => open(user, stored)}>
      {text}
    </Button>
  );

  const row = (r: EntryRow) => (
    <li key={r.user} data-entry-row={r.user} className={ROW}>
      <span className="font-medium">{r.user}</span>
      {edit === r.user ? (
        form(r.user)
      ) : (
        <>
          <span data-entry-value="" className="font-mono">
            {shownValue(o, r)}
          </span>
          <span className="min-w-0 break-words text-sm text-text-muted">
            {(r.set_by && r.set_by !== r.user ? 'set by ' + r.set_by : 'entered') + ', ' + dayDate(r.updated_at)}
            {r.delivered ? '' : ' · not delivered: ' + (r.why || 'unknown')}
          </span>
          <span className="flex flex-wrap gap-2 sm:ml-auto">
            {o.admin_override && r.why !== 'no access' && r.why !== 'directory unavailable' && editBtn(r.user, 'Edit', r.value)}
            <Button
              write
              type="button"
              variant="ghost"
              size="sm"
              data-action="entry-clear"
              data-key={o.key}
              data-user={r.user}
              disabled={busy}
              onClick={() => void clear(r.user)}
              className="text-danger-text"
            >
              Clear…
            </Button>
          </span>
        </>
      )}
    </li>
  );

  const d = delivered.filter((r) => match(r.user));
  const s = stored.filter((r) => match(r.user));
  const n = notSet.filter(match);

  return (
    <div ref={root} data-entries={o.key} className="flex min-w-0 flex-col gap-2">
      <p className="text-sm text-text-muted">
        Each person enters their own value on My apps{o.admin_override ? '; administrators may set one for them' : ''}
        {o.unique ? '. Values are unique: no two people can register the same one' : ''}.
      </p>
      <div className="min-w-0 rounded border border-border">
        <div className="flex flex-wrap items-center gap-2 px-3 py-2">
          <span data-entries-count="">
            {delivered.length + ' of ' + plural(total, 'person', 'people') + ' with access ' + (delivered.length === 1 ? 'has' : 'have') + ' entered one'}
          </span>
          <span className="flex-1" />
          <Input
            type="search"
            data-entry-search=""
            data-key={o.key}
            aria-label="Search entered values"
            placeholder="search…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
            className="w-40 max-w-full"
          />
        </div>
        <div data-entries-list={o.key} className="border-t border-border">
          <ul data-entries-delivered="" className={ROWS}>
            {d.length ? d.map(row) : <li className={ROW + ' text-sm text-text-muted'}>{needle ? 'No match.' : 'Nobody has entered one yet.'}</li>}
          </ul>
          {s.length > 0 && (
            <>
              <div className={SUB}>Stored, not delivered</div>
              <ul data-entries-stored="" className={ROWS}>
                {s.map(row)}
              </ul>
            </>
          )}
          {n.length > 0 && (
            <>
              <div className={SUB}>Not set</div>
              <ul data-entries-notset="" className={ROWS}>
                {n.map((u) => (
                  <li key={u} data-entry-row={u} className={ROW}>
                    <span className="font-medium">{u}</span>
                    {edit === u ? form(u) : o.admin_override && <span className="sm:ml-auto">{editBtn(u, 'Set', null)}</span>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
      {error && (
        <div data-entry-error="" role="alert" className="text-sm text-danger-text">
          {error}
        </div>
      )}
    </div>
  );
}
