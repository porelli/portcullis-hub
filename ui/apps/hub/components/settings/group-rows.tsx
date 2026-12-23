'use client';

/**
 * <GroupRows o draft dispatch errors onInvalid>: a person-scope option's
 * per-group rows (or a group-scope option's values), as the old
 * settings.js rowsHtml / personHtml / groupScopeHtml drew them:
 *
 * - the rows (data-rows="<key>"), each data-row="<uid>" with data-uid: under
 *   the priority rule a grip (data-handle, drag onto another row) and its
 *   rank "1.", the group <Pick kind="group"> (data-row-group="<key>", the
 *   old input's hook), the value editor (where="row"), and ▲ / ▼ (row-up,
 *   row-down: the keyboard's way to reorder) and ✕ (row-remove);
 * - a person-scope option's "Everyone else with access" row last;
 * - *Add group* (row-add);
 * - a saved row whose group has gone from the directory (or is refused)
 *   shows why under it at once, a typed group once it is complete;
 * - a privileged option's refused groups (data-refused-group) with the
 *   server's reasons;
 * - "When someone is in several groups:" with the resolve choice
 *   (data-resolve, RESOLVE_LABEL).
 *
 * Who gets what is <WhoGetsWhat>, placed after this by the tab.
 *
 * Errors are by draft key (lib/settings/errors): a row is
 * "<key>\u0000<uid>", the default row the option's key. errors are the
 * server's refusals; onInvalid(key, msg | null) reports this component's
 * own: a row without a usable group ("<key>\0<uid>"), an editor's text
 * that is no value ("…\0value", "<key>\0default") and a saved row whose
 * group is stale or refused ("<key>\0<uid>\0saved", at once).
 */
import * as React from 'react';
import type { OptionView } from '@portcullis/api';
import { Button, cn, useSession } from '@portcullis/ui';
import { type Draft, setPersonDefault, setResolve, setRows } from '../../lib/settings/draft';
import {
  type GroupRow,
  addRow,
  groupChoices,
  moveRow,
  removeRow,
  rowGroupError,
  savedRowErrors,
  setRowGroup,
  setRowValue,
} from '../../lib/settings/groups';
import { peopleGroupHref } from '../../lib/apps/people';
import { RESOLVE_LABEL, canonical } from '../../lib/settings/values';
import { Editor } from './editors/editor';
import { Pick } from './editors/pick';
import { type Reading, useEditorOff } from './editors/option-field';

export interface GroupRowsProps {
  o: OptionView;
  draft: Draft;
  /** Applies a change to the newest draft. */
  dispatch: (fn: (d: Draft) => Draft) => void;
  /** The server's refusals shown here, by draft key. */
  errors?: Record<string, string>;
  /** A row's or the default's own error appeared (msg) or went (null). */
  onInvalid?: (key: string, msg: string | null) => void;
}

const ACT = 'min-w-[var(--pc-touch)]';
const SELECT =
  'rounded border border-border bg-surface px-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50';
const rowKey = (key: string, uid: string) => key + '\u0000' + uid;

/** A new row's value: the "everyone else" value, else the type's empty one (the old newRowValue). */
export function newRowValue(o: OptionView, d: Draft): unknown {
  const p = d.person[o.key];
  if (p) return JSON.parse(JSON.stringify(p.default === undefined ? null : p.default));
  switch (o.type) {
    case 'bool':
      return false;
    case 'list':
    case 'multi_enum':
    case 'groups':
    case 'users':
      return [];
    case 'enum':
      return (o.options || [])[0] ? o.options![0]!.value : '';
    default:
      return canonical(o, o.default);
  }
}

export function GroupRows({ o, draft, dispatch, errors, onInvalid }: GroupRowsProps) {
  const root = React.useRef<HTMLDivElement>(null);
  const focusNext = React.useRef<string[] | null>(null);
  const drag = React.useRef<string | null>(null);
  const [own, setOwn] = React.useState<Record<string, string>>({});
  const [over, setOver] = React.useState<{ uid: string; after: boolean } | null>(null);
  const off = useEditorOff();
  const { people_url: peopleURL } = useSession();

  React.useEffect(() => {
    const want = focusNext.current;
    if (!want || !root.current) return;
    focusNext.current = null;
    for (const s of want) {
      const x = root.current.querySelector<HTMLElement>(s);
      if (x && !(x as HTMLButtonElement).disabled) {
        x.focus();
        return;
      }
    }
  });

  const rows = draft.groups[o.key];
  const dirGroups = draft.panel.directory_groups;
  const saved = React.useMemo(() => (rows ? savedRowErrors(o, rows, dirGroups || []) : {}), [o, rows, dirGroups]);

  // The saved rows' at-once errors are reported too (they block the save,
  // as the old rowErrors did), under "<key>\0<uid>\0saved" so a typed
  // group's own error never clears them; gone rows report null.
  const reported = React.useRef<Record<string, string>>({});
  const invalidRef = React.useRef(onInvalid);
  React.useEffect(() => {
    invalidRef.current = onInvalid;
  });
  React.useEffect(() => {
    const now: Record<string, string> = {};
    for (const [uid, why] of Object.entries(saved)) now[o.key + '\u0000' + uid + '\u0000saved'] = why;
    const before = reported.current;
    for (const k of Object.keys(before)) if (!(k in now)) invalidRef.current?.(k, null);
    for (const [k, why] of Object.entries(now)) if (before[k] !== why) invalidRef.current?.(k, why);
    reported.current = now;
  }, [saved, o.key]);
  React.useEffect(
    () => () => {
      for (const k of Object.keys(reported.current)) invalidRef.current?.(k, null);
    },
    [],
  );

  if (!rows) return null;
  const p = draft.person[o.key];
  const rule = p ? p.resolve || o.resolve || 'max' : '';
  const priority = rule === 'priority';
  const dir = draft.panel.directory_groups || [];
  const label = o.label || o.key;

  const setErr = (k: string, msg: string | null) => {
    setOwn((m) => {
      if ((m[k] || null) === msg) return m;
      const n = { ...m };
      if (msg) n[k] = msg;
      else delete n[k];
      return n;
    });
    onInvalid?.(k, msg);
  };
  const update = (fn: (rs: GroupRow[]) => GroupRow[]) => dispatch((d) => setRows(d, o.key, fn(d.groups[o.key] || [])));

  const sel = (action: string, uid: string) => '[data-action="' + action + '"][data-uid="' + CSS.escape(uid) + '"]';
  const groupSel = (uid: string) => '[data-row-group][data-uid="' + CSS.escape(uid) + '"]';

  const move = (uid: string, dir1: -1 | 1) => {
    const i = rows.findIndex((r) => r.uid === uid);
    if (moveRow(rows, uid, i + dir1) === rows) return;
    const a = dir1 < 0 ? 'row-up' : 'row-down';
    focusNext.current = [sel(a, uid), sel(dir1 < 0 ? 'row-down' : 'row-up', uid), groupSel(uid)];
    update((rs) => moveRow(rs, uid, rs.findIndex((r) => r.uid === uid) + dir1));
  };
  const remove = (uid: string) => {
    focusNext.current = ['[data-action="row-add"]'];
    setErr(rowKey(o.key, uid), null);
    update((rs) => removeRow(rs, uid));
  };
  const add = () => {
    const next = addRow(rows, newRowValue(o, draft));
    const uid = next[next.length - 1]!.uid;
    focusNext.current = [groupSel(uid)];
    // A row without a group can't be previewed or saved yet.
    setErr(rowKey(o.key, uid), 'choose a group');
    dispatch((d) => setRows(d, o.key, [...(d.groups[o.key] || []), next[next.length - 1]!]));
  };

  /** A typed group judged once it is complete (chosen from the list, or the field left). */
  const judge = (r: GroupRow, v: string) => {
    const msg = rowGroupError(o, rows, r.uid, v, !!r.group0 && v === r.group0, dir);
    setErr(rowKey(o.key, r.uid), msg);
  };
  const onGroup = (r: GroupRow, text: string, picked?: string) => {
    const v = (picked ?? text).trim();
    update((rs) => setRowGroup(rs, r.uid, v));
    if (picked !== undefined) judge(r, v);
    else setErr(rowKey(o.key, r.uid), null); // typing only clears
  };
  const onGroupLeft = (r: GroupRow) => {
    // A typed name in another case is the directory's name.
    const same = groupChoices(o, rows, r.uid, dir).find((c) => c.name.toLowerCase() === r.group.toLowerCase());
    const v = same ? same.name : r.group;
    if (v !== r.group) update((rs) => setRowGroup(rs, r.uid, v));
    judge(r, v);
  };
  const onValue = (r: GroupRow, rd: Reading) => {
    const k = rowKey(o.key, r.uid) + '\u0000value';
    if (rd.error !== undefined) {
      setErr(k, rd.error);
      return;
    }
    setErr(k, null);
    update((rs) => setRowValue(rs, r.uid, rd.empty ? null : rd.value));
  };
  const onDefault = (rd: Reading) => {
    const k = o.key + '\u0000default';
    if (rd.error !== undefined) {
      setErr(k, rd.error);
      return;
    }
    setErr(k, null);
    dispatch((d) => setPersonDefault(d, o.key, rd.empty ? null : rd.value));
  };

  const drop = (target: string, after: boolean) => {
    const from = drag.current;
    drag.current = null;
    setOver(null);
    if (!from || from === target) return;
    update((rs) => {
      const i = rs.findIndex((x) => x.uid === from);
      let to = rs.findIndex((x) => x.uid === target);
      if (i < 0 || to < 0) return rs;
      if (after) to++;
      if (i < to) to--;
      return moveRow(rs, from, to);
    });
  };
  const half = (e: React.DragEvent<HTMLElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    return e.clientY >= b.top + b.height / 2;
  };

  const refused = o.privileged ? (o.group_choices || []).filter((c) => c.disabled) : [];
  const choices = [o.resolve, ...(o.resolve_choices || [])].filter((x, i, a): x is string => !!x && a.indexOf(x) === i);

  return (
    <div ref={root} className="flex min-w-0 flex-col gap-3">
      {priority && (
        <p className="text-sm text-text-muted">Order matters: the first group a person is in gives their value. Drag the handles or use ▲ ▼.</p>
      )}
      {!p && !rows.length && <p className="text-sm text-text-muted">No group has a value yet.</p>}
      <ol data-rows={o.key} className="flex min-w-0 flex-col gap-2">
        {rows.map((r, i) => {
          const rk = rowKey(o.key, r.uid);
          const stale = saved[r.uid] || null;
          const err = (errors && errors[rk]) || own[rk] || own[rk + '\u0000value'] || stale || '';
          const name = r.group || 'row';
          return (
            <li
              key={r.uid}
              data-row={r.uid}
              data-uid={r.uid}
              data-key={o.key}
              data-drop={over && over.uid === r.uid ? (over.after ? 'after' : 'before') : undefined}
              onDragOver={(e) => {
                if (!drag.current) return;
                e.preventDefault();
                if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
                const after = half(e);
                if (!over || over.uid !== r.uid || over.after !== after) setOver({ uid: r.uid, after });
              }}
              onDrop={(e) => {
                if (!drag.current) return;
                e.preventDefault();
                drop(r.uid, half(e));
              }}
              className={cn(
                'flex min-w-0 flex-wrap items-center gap-2 rounded border border-transparent',
                over && over.uid === r.uid && (over.after ? 'border-b-focus' : 'border-t-focus'),
              )}
            >
              {priority && (
                <>
                  <span
                    data-handle=""
                    data-key={o.key}
                    data-uid={r.uid}
                    draggable={!off}
                    aria-hidden="true"
                    onDragStart={(e) => {
                      drag.current = r.uid;
                      if (e.dataTransfer) {
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', r.uid);
                      }
                    }}
                    onDragEnd={() => {
                      drag.current = null;
                      setOver(null);
                    }}
                    className={cn('select-none px-1 text-text-muted', off ? 'cursor-not-allowed' : 'cursor-grab')}
                  >
                    ⠿
                  </span>
                  <span data-rank="" className="w-6 text-sm tabular-nums">
                    {i + 1}.
                  </span>
                </>
              )}
              <span className="min-w-[10rem] flex-1" onBlur={() => onGroupLeft(r)}>
                <Pick
                  kind="group"
                  data-row-group={o.key}
                  data-key={o.key}
                  data-uid={r.uid}
                  label="Group"
                  placeholder={r.group ? 'group' : 'choose a group…'}
                  value={r.group}
                  items={pickItems(o, rows, r.uid, dir)}
                  aria-invalid={err ? true : undefined}
                  className="font-mono"
                  onChange={(text, picked) => onGroup(r, text, picked)}
                />
              </span>
              <Editor
                o={o}
                where="row"
                uid={r.uid}
                value={r.value}
                label={label + ' for ' + (r.group || 'the new row')}
                onChange={(rd) => onValue(r, rd)}
                className="block min-w-0 flex-1"
              />
              <span data-row-actions="" className="flex flex-wrap gap-2">
                {priority && (
                  <>
                    <Button
                      write
                      type="button"
                      variant="ghost"
                      size="sm"
                      data-action="row-up"
                      data-key={o.key}
                      data-uid={r.uid}
                      aria-label={'Move ' + name + ' up'}
                      disabled={i === 0}
                      onClick={() => move(r.uid, -1)}
                      className={ACT}
                    >
                      <span aria-hidden="true">▲</span>
                    </Button>
                    <Button
                      write
                      type="button"
                      variant="ghost"
                      size="sm"
                      data-action="row-down"
                      data-key={o.key}
                      data-uid={r.uid}
                      aria-label={'Move ' + name + ' down'}
                      disabled={i === rows.length - 1}
                      onClick={() => move(r.uid, 1)}
                      className={ACT}
                    >
                      <span aria-hidden="true">▼</span>
                    </Button>
                  </>
                )}
                <Button
                  write
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-action="row-remove"
                  data-key={o.key}
                  data-uid={r.uid}
                  aria-label={'Remove the row for ' + (r.group || 'the new group')}
                  onClick={() => remove(r.uid)}
                  className={ACT}
                >
                  <span aria-hidden="true">✕</span>
                </Button>
              </span>
              {err && (
                <div data-row-err="" role="alert" className="w-full text-sm text-danger-text">
                  {err}
                </div>
              )}
            </li>
          );
        })}
        {p && (
          <li data-row-default="" className="flex min-w-0 flex-col gap-1">
            <span className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="text-sm font-medium">Everyone else with access</span>
              <Editor
                o={o}
                where="default"
                value={p.default}
                label={label + ' for everyone else with access'}
                onChange={onDefault}
                className="block min-w-0 flex-1"
              />
            </span>
            {((errors && errors[o.key]) || own[o.key + '\u0000default']) && (
              <div role="alert" className="text-sm text-danger-text">
                {(errors && errors[o.key]) || own[o.key + '\u0000default']}
              </div>
            )}
          </li>
        )}
      </ol>
      <div>
        <Button write type="button" variant="outline" size="sm" data-action="row-add" data-key={o.key} onClick={add}>
          + Add group
        </Button>
      </div>
      {refused.length > 0 && (
        <div className="text-sm">
          <span>Can&apos;t grant a privileged value:</span>
          <ul className="mt-1 flex flex-col gap-1">
            {refused.map((c) => (
              <li key={c.name} data-refused-group={c.name} className="break-words">
                <a className="font-mono underline" href={peopleGroupHref(peopleURL, c.name)} target="_blank" rel="noopener">
                  {c.name}
                </a>{' '}
                — {c.reason || 'refused'}
              </li>
            ))}
          </ul>
        </div>
      )}
      {p && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span id={'resolve-' + o.key}>When someone is in several groups:</span>
          {choices.length > 1 ? (
            <select
              data-resolve=""
              data-key={o.key}
              aria-labelledby={'resolve-' + o.key}
              value={rule === o.resolve ? '' : rule}
              disabled={off}
              onChange={(e) => {
                const v = e.target.value;
                focusNext.current = ['[data-resolve]'];
                dispatch((d) => setResolve(d, o.key, v));
              }}
              className={SELECT}
              style={{ minHeight: 'var(--pc-touch)' }}
            >
              {choices.map((c) => (
                <option key={c} value={c === o.resolve ? '' : c}>
                  {(RESOLVE_LABEL[c] || c) + (c === o.resolve ? ' (template)' : '')}
                </option>
              ))}
            </select>
          ) : (
            <strong>{RESOLVE_LABEL[rule] || rule}</strong>
          )}
        </div>
      )}
    </div>
  );
}

/** The group choices as the picker lists them (undefined: the directory's own groups, read by the picker). */
function pickItems(o: OptionView, rows: GroupRow[], uid: string, dir: string[]) {
  const cs = groupChoices(o, rows, uid, dir);
  if (!cs.length) return undefined;
  return cs.map((c) => ({ value: c.name, disabled: c.disabled, reason: c.reason }));
}
