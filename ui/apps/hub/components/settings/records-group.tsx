'use client';

/**
 * <RecordsGroup id o draft dispatch errors onFolder saving>: a records
 * option (contract §13.20; the old settings.js recordsHtml and
 * recordCardHtml) inside data-records="<key>":
 *
 * - one card per record of the draft's order (data-record="<id>" and
 *   data-id, ruling R1): its title "Share 1 · Family photos"
 *   (data-record-title), "served" or "Not served: <why>", ↑ / ↓ / Remove
 *   (record-up, record-down, record-remove; a row of their own on the
 *   phone) and the record's fields as Task 4's editors, each addressed
 *   <key>/<id>/<field> (data-opt, data-err-for);
 * - a removed record as "Removed when you save: … (no file is deleted)."
 *   with Undo (record-undo): no confirm, the removal is undone until the
 *   save (notes 2.3);
 * - a reserved record (not stored before this panel read) as a dashed card;
 * - Add <noun> (record-add), which stores an empty record at once (POST
 *   …/settings/records/<key> {rev}, ruling R10) and adds it to the draft;
 *   a refusal shows next to it (data-records-error);
 * - "At most <max> <nouns>." and the served rule under it.
 *
 * A removed record still counts against max_items until the save: the
 * Hub counts the stored records on an add.
 *
 * A folder field's choice is no draft value (the Hub refuses folder
 * values through the save): onFolder(address, folder id | null) runs the
 * folder assignment (the old openFolderAssign).
 */
import * as React from 'react';
import { api, unwrap, type ApiError, type ManifestOption, type OptionView, type RecordAdded } from '@portcullis/api';
import { Badge, Button, Mono, cn } from '@portcullis/ui';
import type { Draft } from '../../lib/settings/draft';
import { refusalText } from '../../lib/settings/errors';
import {
  addRecord,
  addText,
  canMove,
  folderRefOf,
  maxText,
  moveRecord,
  recordFields,
  recordNoun,
  recordTitle,
  recordsFull,
  removeRecord,
  served,
  servedRuleFields,
  setRecordField,
  undoRemove,
  type RecordItem,
} from '../../lib/settings/records';
import { canonical } from '../../lib/settings/values';
import { Editor } from './editors/editor';
import { FolderPick } from './editors/folder';
import type { EditorOption, Reading } from './editors/option-field';

export interface RecordsGroupProps {
  /** The instance id (the add's path). */
  id: string;
  o: OptionView;
  draft: Draft;
  /** Applies a change to the newest draft. */
  dispatch: (fn: (d: Draft) => Draft) => void;
  /** The refusals shown at the record fields, by address (lib/settings/errors fieldKey). */
  errors?: Record<string, string>;
  /** A folder field's choice (null: back to the template's path): the caller runs the assignment. */
  onFolder: (address: string, folder: string | null) => void;
  /** A field's typed text is no value (msg) or is one again (null). */
  onInvalid?: (address: string, msg: string | null) => void;
  /** A save in flight: no add meanwhile. */
  saving?: boolean;
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const sel = (action: string, id: string) => '[data-action="' + action + '"][data-id="' + CSS.escape(id) + '"]';
const ACT = 'min-w-[var(--pc-touch)]';

export function RecordsGroup({ id, o, draft, dispatch, errors, onFolder, onInvalid, saving }: RecordsGroupProps) {
  const root = React.useRef<HTMLDivElement>(null);
  const focusNext = React.useRef<string[] | null>(null);
  const live = React.useRef(true);
  const [adding, setAdding] = React.useState(false);
  const [addError, setAddError] = React.useState('');
  const r = draft.records[o.key];

  React.useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  // After a move, remove, undo or add: the focus where the old refocus put it.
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

  if (!r) return null;
  const noun = recordNoun(o);
  const many = lowerFirst(noun) + 's';
  const full = recordsFull(o, r);
  const max = maxText(o);
  const rule = servedRuleFields(o);

  const move = (rid: string, dir: -1 | 1) => {
    const action = dir < 0 ? 'record-up' : 'record-down';
    focusNext.current = [sel(action, rid), sel(dir < 0 ? 'record-down' : 'record-up', rid)];
    dispatch((d) => moveRecord(d, o.key, rid, dir));
  };
  const remove = (rid: string) => {
    focusNext.current = [sel('record-undo', rid)];
    dispatch((d) => removeRecord(d, o.key, rid));
  };
  const undo = (rid: string) => {
    focusNext.current = [sel('record-remove', rid)];
    dispatch((d) => undoRemove(d, o.key, rid));
  };
  const add = async () => {
    if (adding || saving) return;
    setAdding(true);
    setAddError('');
    try {
      const res = await unwrap<RecordAdded>(
        await api.POST('/api/instances/{id}/settings/records/{key}', {
          params: { path: { id, key: o.key } },
          body: { rev: r.rev },
        }),
      );
      if (!live.current) return;
      focusNext.current = [
        '[data-record="' + CSS.escape(res.id) + '"] input:not([type="checkbox"]), [data-record="' + CSS.escape(res.id) + '"] select, [data-record="' + CSS.escape(res.id) + '"] textarea',
      ];
      dispatch((d) => addRecord(d, o.key, res));
    } catch (err) {
      if (!live.current) return;
      setAddError(refusalText(err as ApiError));
    } finally {
      if (live.current) setAdding(false);
    }
  };

  return (
    <div ref={root} data-records={o.key} className="flex min-w-0 flex-col gap-3">
      {!r.items.length && <p className="text-sm text-text-muted">No {many} yet.</p>}
      {r.items.map((it, i) => (
        <RecordCard
          key={it.id}
          o={o}
          draft={draft}
          it={it}
          index={i}
          up={canMove(r, it.id, -1)}
          down={canMove(r, it.id, 1)}
          errors={errors}
          dispatch={dispatch}
          onFolder={onFolder}
          onInvalid={onInvalid}
          onMove={move}
          onRemove={remove}
        />
      ))}
      {r.removed.length > 0 && (
        <div className="flex flex-col gap-2">
          {r.removed.map((rid) => (
            <div
              key={rid}
              data-record-removed={rid}
              className="flex flex-wrap items-center gap-2 rounded border border-border bg-surface-2 px-3 py-2 text-sm"
            >
              <span className="min-w-0 flex-1 break-words">
                Removed when you save: {noun} <b className="line-through">{r.views[rid]?.title || rid}</b> (no file is deleted).
              </span>
              <Button write type="button" variant="outline" size="sm" data-action="record-undo" data-key={o.key} data-id={rid} onClick={() => undo(rid)}>
                Undo
              </Button>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button
          write
          type="button"
          variant="outline"
          size="sm"
          data-action="record-add"
          data-key={o.key}
          disabled={full || adding || !!saving}
          onClick={add}
        >
          {adding ? 'Adding…' : addText(o)}
        </Button>
        {max && <span className="text-sm text-text-muted">{max}</span>}
      </div>
      {addError && (
        <p data-records-error="" role="alert" className="text-sm text-danger-text">
          {addError}
        </p>
      )}
      {rule.length > 0 && (
        <div className="text-sm text-text-muted">
          A {lowerFirst(noun)} is served once its required fields are set and it has{' '}
          {rule.map((n, i) => (
            <React.Fragment key={n}>
              {i > 0 && ' or '}
              <em>{n}</em>
            </React.Fragment>
          ))}
          .
        </div>
      )}
    </div>
  );
}

interface CardProps {
  o: OptionView;
  draft: Draft;
  it: RecordItem;
  index: number;
  up: boolean;
  down: boolean;
  errors?: Record<string, string>;
  dispatch: RecordsGroupProps['dispatch'];
  onFolder: RecordsGroupProps['onFolder'];
  onInvalid?: RecordsGroupProps['onInvalid'];
  onMove: (id: string, dir: -1 | 1) => void;
  onRemove: (id: string) => void;
}

function RecordCard({ o, draft, it, index, up, down, errors, dispatch, onFolder, onInvalid, onMove, onRemove }: CardProps) {
  const view = draft.records[o.key]!.views[it.id] || {};
  const name = recordNoun(o) + ' ' + (index + 1);
  const title = recordTitle(o, it);
  const st = served(o, view, it);
  const isNew = view.position === undefined;
  const act = (action: string, aria: string, off: boolean, onClick: () => void, children: React.ReactNode, danger?: boolean) => (
    <Button
      write
      type="button"
      variant="outline"
      size="sm"
      data-action={action}
      data-key={o.key}
      data-id={it.id}
      aria-label={aria}
      disabled={off}
      onClick={onClick}
      className={cn(ACT, danger && 'text-danger-text')}
    >
      {children}
    </Button>
  );
  return (
    <div
      data-record={it.id}
      data-id={it.id}
      data-key={o.key}
      data-new={isNew ? '' : undefined}
      className={cn('flex min-w-0 flex-col gap-2 rounded-lg border p-3', isNew ? 'border-dashed border-border' : 'border-border')}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span data-record-title="" className="min-w-0 break-words font-medium">
          {name} · {title || <em>Untitled</em>}
        </span>
        {st.served ? (
          <Badge variant="success">served</Badge>
        ) : (
          <span className="text-sm text-warn-text">{st.why}</span>
        )}
        <span data-record-actions="" className="flex w-full flex-wrap gap-2 sm:ml-auto sm:w-auto">
          {act('record-up', 'Move ' + name + ' up', !up, () => onMove(it.id, -1), <span aria-hidden="true">↑</span>)}
          {act('record-down', 'Move ' + name + ' down', !down, () => onMove(it.id, 1), <span aria-hidden="true">↓</span>)}
          {act('record-remove', 'Remove ' + name, false, () => onRemove(it.id), 'Remove', true)}
        </span>
      </div>
      <div className="grid min-w-0 gap-x-4 sm:grid-cols-2">
        {recordFields(o).map((f) => (
          <RecordField
            key={f.key}
            o={o}
            draft={draft}
            it={it}
            f={f}
            name={name}
            error={errors ? errors[o.key + '/' + it.id + '/' + f.key] : undefined}
            dispatch={dispatch}
            onFolder={onFolder}
            onInvalid={onInvalid}
          />
        ))}
      </div>
      {/* A standing hint, not a refusal: plain text (never announced as an alert). */}
      {st.need && (
        <div data-record-need="" className="text-sm text-warn-text">
          {st.need}
        </div>
      )}
    </div>
  );
}

interface FieldProps {
  o: OptionView;
  draft: Draft;
  it: RecordItem;
  f: ManifestOption;
  name: string;
  error?: string;
  dispatch: RecordsGroupProps['dispatch'];
  onFolder: RecordsGroupProps['onFolder'];
  onInvalid?: RecordsGroupProps['onInvalid'];
}

/** The old recordFieldInner: head, description, the editor (or the folder pick), the path hint and the error slot. */
function RecordField({ o, draft, it, f, name, error, dispatch, onFolder, onInvalid }: FieldProps) {
  const addr = o.key + '/' + it.id + '/' + f.key;
  // A field that goes (its record removed) takes its mark with it.
  const invalidRef = React.useRef(onInvalid);
  React.useEffect(() => {
    invalidRef.current = onInvalid;
  });
  React.useEffect(() => () => invalidRef.current?.(addr, null), [addr]);
  const v = it.values[f.key];
  const label = name + ' ' + (f.label || f.key);
  const fo = { ...f, key: addr } as EditorOption;
  const onChange = (rd: Reading) => {
    if (rd.error !== undefined) {
      onInvalid?.(addr, rd.error);
      return;
    }
    onInvalid?.(addr, null);
    dispatch((d) => setRecordField(d, o.key, it.id, f.key, rd.empty ? null : rd.value));
  };
  const editor = () => {
    const unset = v === undefined || v === null;
    return <Editor o={fo} where="record" value={unset ? canonical(f, f.default) : v} label={label} onChange={onChange} />;
  };
  let inner: React.ReactNode;
  if (f.type === 'secret') {
    inner = <div className="text-sm text-text-muted">A secret field: not editable in this panel.</div>;
  } else if (f.type === 'path') {
    const ref = folderRefOf(v);
    const pick = (
      <FolderPick
        o={{ key: addr, label, folder_only: f.folder_only }}
        value={v}
        onChoose={(folder) => onFolder(addr, folder)}
        onUseDefault={ref ? () => onFolder(addr, null) : undefined}
      />
    );
    inner = (
      <>
        {pick}
        {!ref && !f.folder_only && editor()}
        <PathHint f={f} id={it.id} draft={draft} />
      </>
    );
  } else {
    inner = editor();
  }
  return (
    <div data-opt={addr} className="flex min-w-0 flex-col gap-2 py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium">{f.label || f.key}</span>
        {f.required && <span className="rounded border border-border px-1.5 text-xs text-text-muted">required</span>}
      </div>
      {f.description && <div className="text-sm text-text-muted">{f.description}</div>}
      {inner}
      <div data-err-for={addr} role="alert" hidden={!error} className="text-sm text-danger-text">
        {error || ''}
      </div>
    </div>
  );
}

/**
 * The old pathHint: the mount (a record field's with its record's id) and
 * "the app writes here as uid:gid". Shared with the tab's instance path
 * options (no id: the mount as the template says it).
 */
export function PathHint({ f, id, draft }: { f: Pick<ManifestOption, 'target' | 'mode' | 'writes_as'>; id?: string; draft: Draft }) {
  const ref = (x: number | string): string => {
    if (typeof x === 'number') return String(x);
    const ro = draft.panel.options.find((p) => p.key === x);
    const val = ro ? (draft.values[x] !== null && draft.values[x] !== undefined ? draft.values[x] : canonical(ro, ro.default)) : null;
    return val === null || val === undefined ? String(x) : String(val);
  };
  return (
    <>
      {f.target && (
        <div className="text-sm text-text-muted">
          Mounted in {f.target.service} at <Mono>{id === undefined ? f.target.mount : f.target.mount.replace('{id}', id)}</Mono>
          {f.mode ? ' (' + f.mode + ')' : ''}.
        </div>
      )}
      {f.writes_as && (
        <div className="text-sm text-text-muted">
          The app writes here as <Mono>{ref(f.writes_as.uid) + ':' + ref(f.writes_as.gid)}</Mono>.
        </div>
      )}
    </>
  );
}
