'use client';

/**
 * One value the caller enters themselves (web/myapps.js entryHtml and
 * entryAction; spec call 32): the label and description, the control its
 * input type asks for (with the option's own constraints; the Hub checks
 * them again), Save and Clear, and the status line.
 *
 *   - Save reads the control (readEntry): a bad value shows under the field
 *     as role="alert" and sends nothing; otherwise PUT {value}, and the row
 *     redraws from the answer. Clear sends DELETE and redraws unset.
 *   - A refusal is the Hub's text, under the field (role="alert"), never
 *     parsed.
 *   - A click while the row is busy does nothing; an answer for an older
 *     click of this row never draws (the old row.maSeq).
 *   - Each write then refetches ['me-apps'].
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, unwrap, type MyAppEntry } from '@portcullis/api';
import { Button, Input, cn, useDay } from '@portcullis/ui';
import { entrySet, entryStatus, htmlPattern, readEntry } from '../../lib/my-apps/entry';
import { ME_APPS_KEY } from '../../lib/my-apps/queries';
import { FieldError } from './parts';

const TOUCH = { minHeight: 'var(--pc-touch)' } as const;

/** The control's starting value: a boolean for bool, else the value as text. */
function draftOf(e: MyAppEntry): string | boolean {
  if (e.input?.type === 'bool') return e.value === true;
  return entrySet(e) ? String(e.value) : '';
}

function Control({
  id,
  e,
  draft,
  setDraft,
  onEnter,
}: {
  id: string;
  e: MyAppEntry;
  draft: string | boolean;
  setDraft: (v: string | boolean) => void;
  onEnter: () => void;
}) {
  const inp = e.input || { type: 'text' };
  const hooks = { id, 'data-ma-input': '', 'data-ma-type': inp.type };
  const enter = (ev: React.KeyboardEvent) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      onEnter();
    }
  };
  switch (inp.type) {
    case 'bool':
      return (
        <input
          type="checkbox"
          {...hooks}
          checked={draft === true}
          onChange={(ev) => setDraft(ev.target.checked)}
          className="h-5 w-5"
          style={{ minWidth: 'var(--pc-touch)', minHeight: 'var(--pc-touch)' }}
        />
      );
    case 'enum':
      return (
        <select
          {...hooks}
          value={String(draft)}
          onChange={(ev) => setDraft(ev.target.value)}
          className="h-10 min-w-0 rounded border border-border bg-surface px-2"
          style={TOUCH}
        >
          <option value="">— choose —</option>
          {(inp.options || []).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label || o.value}
            </option>
          ))}
        </select>
      );
    case 'int':
      return (
        <span className="inline-flex min-w-0 items-center gap-2">
          <Input
            {...hooks}
            type="number"
            step={1}
            inputMode="numeric"
            min={typeof inp.min === 'number' ? inp.min : undefined}
            max={typeof inp.max === 'number' ? inp.max : undefined}
            value={String(draft)}
            onChange={(ev) => setDraft(ev.target.value)}
            onKeyDown={enter}
            className="w-32"
            style={TOUCH}
          />
          {inp.unit ? <span className="text-sm text-text-muted">{inp.unit}</span> : null}
        </span>
      );
  }
  return (
    <Input
      {...hooks}
      type="text"
      autoComplete="off"
      spellCheck={false}
      maxLength={inp.max_len || undefined}
      minLength={inp.min_len || undefined}
      pattern={(inp.pattern && htmlPattern(inp.pattern)) || undefined}
      value={String(draft)}
      onChange={(ev) => setDraft(ev.target.value)}
      onKeyDown={enter}
      className="min-w-0 flex-1"
      style={TOUCH}
    />
  );
}

export function EntryRow({ appID, e: given }: { appID: string; e: MyAppEntry }) {
  const qc = useQueryClient();
  const day = useDay();
  const [e, setE] = React.useState(given);
  const [draft, setDraft] = React.useState<string | boolean>(() => draftOf(given));
  const [busy, setBusy] = React.useState<'' | 'save' | 'clear'>('');
  const [error, setError] = React.useState('');
  const [cleared, setCleared] = React.useState(false);
  const seq = React.useRef(0);
  const busyRef = React.useRef(false);

  // A newer read of the cards redraws the row from it (adjusted while
  // rendering, React's pattern for state derived from a prop).
  const [seen, setSeen] = React.useState(given);
  if (seen !== given) {
    setSeen(given);
    setE(given);
    setDraft(draftOf(given));
    setCleared(false);
  }

  const id = `ma-in-${appID}-${e.key}`;
  const errId = `${id}-err`;

  const run = async (act: 'save' | 'clear') => {
    if (busyRef.current) return;
    let value: unknown;
    if (act === 'save') {
      const r = readEntry(e.input?.type || 'text', draft);
      if ('error' in r) {
        setError(r.error);
        return;
      }
      value = r.value;
    }
    const mine = ++seq.current;
    busyRef.current = true;
    setBusy(act);
    setError('');
    const path = { params: { path: { instance: appID, key: e.key } } };
    try {
      if (act === 'save') {
        const next = await unwrap<MyAppEntry>(
          await api.PUT('/api/me/apps/{instance}/values/{key}', { ...path, body: { value } })
        );
        if (mine !== seq.current) return;
        setE(next);
        setDraft(draftOf(next));
        setCleared(false);
      } else {
        await unwrap<void>(await api.DELETE('/api/me/apps/{instance}/values/{key}', path));
        if (mine !== seq.current) return;
        const next = { ...e, value: null, display: undefined, set_by_admin: undefined, updated_at: undefined };
        setE(next);
        setDraft(draftOf(next));
        setCleared(true);
      }
      void qc.invalidateQueries({ queryKey: ME_APPS_KEY });
    } catch (err) {
      if (mine !== seq.current) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (mine === seq.current) {
        busyRef.current = false;
        setBusy('');
      }
    }
  };

  const status =
    busy === 'save' ? 'Saving…' : busy === 'clear' ? 'Clearing…' : (cleared ? 'Cleared · ' : '') + entryStatus(e, day);

  return (
    <div className="ma-value ma-entry py-2" data-ma-entry="" data-ma-app={appID} data-ma-key={e.key}>
      <dt>
        <label htmlFor={id} className="text-sm font-medium">
          {e.label || e.key}
        </label>
      </dt>
      <dd className="min-w-0">
        {e.description ? <div className="text-sm text-text-muted break-words">{e.description}</div> : null}
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-2">
          <Control id={id} e={e} draft={draft} setDraft={setDraft} onEnter={() => void run('save')} />
          <Button
            type="button"
            size="sm"
            write
            data-ma-act="save"
            disabled={!!busy}
            onClick={() => void run('save')}
            style={TOUCH}
            aria-describedby={error ? errId : undefined}
          >
            Save
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            write
            data-ma-act="clear"
            disabled={!!busy || !entrySet(e)}
            onClick={() => void run('clear')}
            style={TOUCH}
          >
            Clear
          </Button>
        </div>
        {error ? <FieldError id={errId}>{error}</FieldError> : null}
        <div className={cn('mt-1 text-sm text-text-muted')} data-ma-status="" role="status">
          {status}
        </div>
        {e.unique ? (
          <div className="text-sm text-text-muted">
            Must be yours: no two people of this app can register the same value.
          </div>
        ) : null}
      </dd>
    </div>
  );
}
