'use client';

/**
 * <OptionBlock o …>: one option of the Settings tab inside its
 * <OptionField> frame, by scope (the old settings.js optionInner):
 *
 * - instance: a secret (<SecretEditor>), a records group (<RecordsGroup>),
 *   else the value (the old instanceInner): the editor (where="value"),
 *   then "template default (…)" / "not set" while it is the default, else
 *   *Use default* (data-action="use-default", back to the template's
 *   default); a path option's shared-folder pick and its mount hint, and
 *   the memory hint of a profile_memory option;
 * - person: the per-group rows and the person default (<GroupRows>), then
 *   who gets what (<WhoGetsWhat>);
 * - group: the per-group rows;
 * - person_entered: the stored entries (<PersonEntries>);
 * - verified_email: who has no verified email (the old verifiedEmailHtml).
 *
 * Errors: `errors` are the server's refusals by draft key
 * (lib/settings/errors), the option's own shown in its data-err-for slot;
 * onInvalid(key, msg | null) reports a value that is no value yet (the
 * tab blocks Save while any is reported).
 */
import * as React from 'react';
import type { OptionView, Preview, UsageView } from '@portcullis/api';
import { Button } from '@portcullis/ui';
import { type Draft, setSecret, setValue } from '../../lib/settings/draft';
import { folderRefOf } from '../../lib/settings/records';
import { canonical, plural, scopeOf } from '../../lib/settings/values';
import { Editor } from './editors/editor';
import { FolderPick } from './editors/folder';
import { MemoryHint } from './editors/memory-hint';
import { OptionField, type Reading } from './editors/option-field';
import { SecretEditor } from './editors/secret';
import { GroupRows } from './group-rows';
import { PersonEntries } from './person-entries';
import { PathHint, RecordsGroup } from './records-group';
import { WhoGetsWhat } from './who-gets-what';

export interface OptionBlockProps {
  /** The instance id. */
  id: string;
  o: OptionView;
  draft: Draft;
  dispatch: (fn: (d: Draft) => Draft) => void;
  /** The server's refusals by draft key. */
  errors: Record<string, string>;
  onInvalid: (key: string, msg: string | null) => void;
  /** A path's or record field's folder choice (null: leave the folder); the tab runs the assignment. */
  onFolder: (address: string, folder: string | null) => void;
  /** The folder-assignment notes by address ('' for none). */
  folderNotes: Record<string, string>;
  saving: boolean;
  /** The newest preview (null: none yet). */
  preview: Preview | null;
  previewError: string;
  /** GET /api/usage, for the memory hint (undefined: not read). */
  usage?: UsageView | null;
  /** An entry was saved or cleared: the tab reloads the panel's entries. */
  onEntriesChanged: () => void;
}

/** A gid_from path option is each person's own folder: never a shared folder (F34), so no pick. */
const perPersonTree = (o: OptionView): boolean => !!(o.folder && o.folder.runs_as && o.folder.runs_as.gid_from);

/** Exported for its test (verified-email.test.tsx: the old TestVerifiedEmailPanelJS). */
export function VerifiedEmail({ o, draft }: { o: OptionView; draft: Draft }) {
  const pop = draft.panel.population || { count: 0 };
  const none = pop.no_verified_email || [];
  return (
    <div data-opt={o.key} className="flex min-w-0 flex-col gap-2 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium">{o.label || o.key}</span>
        <span data-scope-tag="" className="rounded border border-border px-1.5 text-xs text-text-muted">
          per person, set by the Hub
        </span>
      </div>
      {o.description && <div className="text-sm text-text-muted">{o.description}</div>}
      {pop.why ? (
        <div className="text-sm text-text-muted">{pop.why}</div>
      ) : !none.length ? (
        <div className="text-sm text-text-muted">Everyone with access has a verified email.</div>
      ) : (
        <>
          <div className="text-sm text-warn-text">
            {plural(none.length, 'member', 'members') +
              ' ' +
              (none.length === 1 ? 'has' : 'have') +
              " no verified email and can't have an account."}
          </div>
          <details className="text-sm">
            <summary className="cursor-pointer" style={{ minHeight: 'var(--pc-touch)' }}>
              Show
            </summary>
            <ul className="pl-4">
              {none.map((u) => (
                <li key={u}>{u}</li>
              ))}
            </ul>
          </details>
        </>
      )}
      {(o.warnings || []).map((w) => (
        <div key={w} className="text-sm text-warn-text">
          <span aria-hidden="true">⚠ </span>
          {w}
        </div>
      ))}
    </div>
  );
}

/** The old instanceInner: the editor, then the default's hint or *Use default*. */
function InstanceValue({
  o,
  draft,
  dispatch,
  onInvalid,
}: Pick<OptionBlockProps, 'o' | 'draft' | 'dispatch' | 'onInvalid'>) {
  // A reset to the default drops a half-typed text too: the editor is new.
  const [mount, setMount] = React.useState(0);
  const v = draft.values[o.key];
  const isDefault = v === null || v === undefined;
  const shown = isDefault ? canonical(o, o.default) : v;
  const onChange = (r: Reading) => {
    if (r.error !== undefined) {
      onInvalid(o.key, r.error);
      return;
    }
    onInvalid(o.key, null);
    dispatch((d) => setValue(d, o.key, r.empty ? null : r.value));
  };
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Editor
        key={mount}
        o={o}
        where="value"
        value={shown}
        onChange={onChange}
        placeholder={o.default_display ? 'default: ' + o.default_display : ''}
        className="block min-w-0 flex-1"
      />
      {isDefault ? (
        <span className="text-sm text-text-muted">
          {o.default_display ? 'template default (' + o.default_display + ')' : 'not set'}
        </span>
      ) : (
        o.default !== undefined && (
          <Button
            write
            type="button"
            variant="outline"
            size="sm"
            data-action="use-default"
            data-key={o.key}
            onClick={() => {
              onInvalid(o.key, null);
              setMount((n) => n + 1);
              dispatch((d) => setValue(d, o.key, null));
            }}
          >
            Use default
          </Button>
        )
      )}
    </div>
  );
}

function Inner(p: OptionBlockProps) {
  const {
    id,
    o,
    draft,
    dispatch,
    errors,
    onInvalid,
    onFolder,
    folderNotes,
    saving,
    preview,
    previewError,
    usage,
    onEntriesChanged,
  } = p;
  const sc = scopeOf(o);
  if (sc === 'person' || sc === 'group') {
    // The option's own refusal shows in its frame (data-err-for), the rows' at their rows.
    const rowErrors: Record<string, string> = {};
    for (const [k, msg] of Object.entries(errors)) if (k.startsWith(o.key + '\u0000')) rowErrors[k] = msg;
    return (
      <>
        <GroupRows o={o} draft={draft} dispatch={dispatch} errors={rowErrors} onInvalid={onInvalid} />
        {sc === 'person' && (
          <WhoGetsWhat
            o={o}
            pop={(preview && preview.population) || draft.panel.population || { count: 0 }}
            op={preview ? (preview.options || {})[o.key] : undefined}
            previewError={previewError}
            name={draft.panel.name || draft.id || ''}
          />
        )}
      </>
    );
  }
  if (sc === 'person_entered') {
    return <PersonEntries id={id} o={o} entries={(draft.panel.entries || {})[o.key]} onChanged={onEntriesChanged} />;
  }
  if (o.type === 'secret') {
    return (
      <SecretEditor
        o={o}
        state={(draft.panel.secrets || {})[o.key]}
        edit={draft.secrets[o.key]}
        onChange={(edit) => dispatch((d) => setSecret(d, o.key, edit))}
      />
    );
  }
  if (o.type === 'records') {
    const recErrors: Record<string, string> = {};
    for (const [k, msg] of Object.entries(errors)) if (k.startsWith(o.key + '/')) recErrors[k] = msg;
    return (
      <>
        <RecordsGroup
          id={id}
          o={o}
          draft={draft}
          dispatch={dispatch}
          errors={recErrors}
          onFolder={onFolder}
          onInvalid={onInvalid}
          saving={saving}
        />
        {Object.entries(folderNotes)
          .filter(([k, n]) => n && k.startsWith(o.key + '/'))
          .map(([k, n]) => (
            <p key={k} data-folder-note={k} className="text-sm text-text-muted">
              {n}
            </p>
          ))}
      </>
    );
  }
  const value = <InstanceValue o={o} draft={draft} dispatch={dispatch} onInvalid={onInvalid} />;
  let body: React.ReactNode = value;
  if (o.type === 'path') {
    const stored = (draft.panel.instance || {})[o.key];
    const ref = folderRefOf(stored);
    const pick = perPersonTree(o) ? null : (
      <FolderPick
        o={o}
        value={stored}
        onChoose={(folder) => onFolder(o.key, folder)}
        onUseDefault={ref ? () => onFolder(o.key, null) : undefined}
      />
    );
    body = (
      <>
        {pick}
        {!ref && value}
        {folderNotes[o.key] && (
          <p data-folder-note={o.key} className="text-sm text-text-muted">
            {folderNotes[o.key]}
          </p>
        )}
        <PathHint f={o} draft={draft} />
      </>
    );
  }
  return (
    <>
      {body}
      {o.profile_memory && <MemoryHint o={o} usage={usage} />}
    </>
  );
}

export function OptionBlock(p: OptionBlockProps) {
  const { o, draft, errors } = p;
  if (o.type === 'verified_email') return <VerifiedEmail o={o} draft={draft} />;
  const needs = (o.requires || []).map((k) => draft.panel.options.find((x) => x.key === k)?.label || k);
  return (
    <OptionField o={o} error={errors[o.key]} needs={needs}>
      <Inner {...p} />
    </OptionField>
  );
}
