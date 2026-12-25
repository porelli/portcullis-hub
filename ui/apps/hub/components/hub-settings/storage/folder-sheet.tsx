'use client';

/**
 * <FolderSheet id? onClose> (was web/folders.js openEdit / saveEdit;
 * Storage mockup, sheet_frames): a shared folder's Add or Edit form in a
 * sheet (full screen below md), mounted while open.
 *
 * - Title "Add a shared folder" / "Edit shared folder", the sub-line
 *   "Settings → Storage" or the folder's <Mono> id. The form is
 *   data-fd-form: Name (#fd-name, focused), new only Server (#fd-server,
 *   only with a ready worker) and Id (#fd-id, slug(name) until typed in),
 *   <PathCheck> (#fd-path, Check path), Description (#fd-desc), new only
 *   the folded gid (#fd-gid), edit only <UsedBy>, the result slot
 *   (data-fd-save-result), Cancel (data-fd-close) and Save (data-fd-save).
 * - Save checks, in the old order and words, the id, the gid and the name,
 *   each under its field, then POSTs {id, name, path, description, create:
 *   false, server?, gid?} or PUTs {name, path, description}. A refusal
 *   stays in the sheet: under its field when it names one shown here, else
 *   in the result slot (role="alert"). Saved: the toast, invalidateFolders,
 *   closed — but a create that answers warnings shows them here and the
 *   sheet becomes the new folder's Edit.
 * - Impersonating: Save (and PathCheck's Create) is the disabled write
 *   with the reason; an Edit's inputs are read only; Check path works.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { api, unwrap, type FolderCreated, type FolderInput, type FolderView } from '@portcullis/api';
import {
  Button,
  Input,
  Label,
  Mono,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  cn,
  toast,
  useCanWrite,
  useMediaQuery,
} from '@portcullis/ui';
import { GID_HINT, GID_PLACEHOLDER, ID_HINT, ID_RE, ID_REFUSAL, slug } from '../../../lib/hub-settings/storage/model';
import { invalidateFolders, useFolders, useServersForFolders } from '../../../lib/hub-settings/storage/queries';
import { shownRefusal } from '../../../lib/hub-settings/refusal';
import { PathCheck } from './path-check';
import { UsedBy } from './used-by';

export const SERVER_HINT = 'The host the folder is on: only that server’s apps can use it.';
export const GID_REFUSAL = 'The gid must be a whole number.';
export const NAME_REFUSAL = 'A name is required.';

const sheetClass = (wide: boolean) =>
  cn('flex flex-col gap-4 overflow-y-auto', wide ? 'w-full! sm:max-w-[560px]!' : 'h-dvh max-h-dvh');

const CONTROL =
  'flex w-full rounded border border-border bg-surface px-3 py-2 text-sm text-text placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50';

type Field = 'name' | 'id' | 'server' | 'path' | 'description' | 'gid';
type Errs = Partial<Record<Field, string>>;

/** A save's answer: a create's warnings and folder; an update's none. */
interface Saved {
  warnings: string[];
  folder?: FolderView;
}

interface Mode {
  isNew: boolean;
  id?: string;
  /** A create's answer, until the list read has it. */
  created?: FolderView;
}

function FieldErr({ field, id, msg }: { field: Field; id: string; msg?: string }) {
  if (!msg) return null;
  return (
    <p id={id} role="alert" data-fd-err={field} className="text-sm text-danger-text [overflow-wrap:anywhere]">
      {msg}
    </p>
  );
}

export function FolderSheet({ id, onClose }: { id?: string; onClose: () => void }) {
  const wide = useMediaQuery('(min-width: 768px)');
  const q = useFolders();
  const [mode, setMode] = React.useState<Mode>({ isNew: !id, id });
  const f = mode.isNew ? undefined : q.data?.find((x) => x.id === mode.id) ?? mode.created;

  let body: React.ReactNode;
  if (mode.isNew || f) {
    body = <FolderForm folder={f} mode={mode} setMode={setMode} onClose={onClose} />;
  } else if (q.isError) {
    body = (
      <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
        The shared folders couldn&apos;t be loaded: {q.error.message}
      </p>
    );
  } else if (q.data) {
    body = (
      <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
        No shared folder {mode.id}.
      </p>
    );
  } else {
    body = <p className="text-sm text-text-muted">Loading…</p>;
  }

  return (
    <Sheet
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <SheetContent
        side={wide ? 'right' : 'bottom'}
        className={sheetClass(wide)}
        // The form focuses the name itself, once it is drawn.
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <SheetHeader className="pr-10 text-left">
          <SheetTitle>{mode.isNew ? 'Add a shared folder' : 'Edit shared folder'}</SheetTitle>
          <SheetDescription>{mode.isNew ? 'Settings → Storage' : <Mono>{mode.id}</Mono>}</SheetDescription>
        </SheetHeader>
        {body}
      </SheetContent>
    </Sheet>
  );
}

function FolderForm({
  folder: f,
  mode,
  setMode,
  onClose,
}: {
  folder?: FolderView;
  mode: Mode;
  setMode: (m: Mode) => void;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const canWrite = useCanWrite();
  const ids = React.useId();
  const servers = useServersForFolders();
  const [name, setName] = React.useState(f?.name ?? '');
  const [idText, setIdText] = React.useState('');
  const [idEdited, setIdEdited] = React.useState(false);
  const [server, setServer] = React.useState('');
  const [path, setPath] = React.useState(f?.path ?? '');
  const [desc, setDesc] = React.useState(f?.description ?? '');
  const [gid, setGid] = React.useState('');
  const [errs, setErrs] = React.useState<Errs>({});
  const [refusal, setRefusal] = React.useState('');
  const [warnings, setWarnings] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState(false);
  const nameRef = React.useRef<HTMLInputElement>(null);
  const idRef = React.useRef<HTMLInputElement>(null);
  const gidRef = React.useRef<HTMLInputElement>(null);
  const pathRef = React.useRef<HTMLInputElement>(null);
  const advanced = React.useRef<HTMLDetailsElement>(null);

  React.useEffect(() => nameRef.current?.focus(), []);

  const isNew = mode.isNew;
  const readOnly = !isNew && !canWrite;
  const idValue = idEdited ? idText : slug(name);
  const workers = servers.data?.workers ?? [];
  const on = isNew ? (workers.some((w) => w.id === server) ? server : '') : (f?.server ?? '');
  const roots = servers.data ? servers.data.bindRoots[on || 'primary'] : undefined;

  const errId = (k: Field) => `${ids}-${k}-err`;
  const hintId = (k: string) => `${ids}-${k}-hint`;
  const described = (k: Field, hint?: string) => [hint, errs[k] ? errId(k) : undefined].filter(Boolean).join(' ') || undefined;

  const fail = (k: Field, msg: string) => {
    setErrs({ [k]: msg });
    if (k === 'gid' && advanced.current) advanced.current.open = true;
    const r = { name: nameRef, id: idRef, gid: gidRef, path: pathRef } as Partial<Record<Field, React.RefObject<HTMLInputElement | null>>>;
    r[k]?.current?.focus();
  };

  const save = async () => {
    if (busy || !canWrite) return;
    setErrs({});
    setRefusal('');
    setWarnings([]);
    const n = name.trim();
    const p = path.trim();
    const description = desc.trim();
    let fid = mode.id ?? '';
    let req: () => Promise<Saved>;
    if (isNew) {
      fid = idValue.trim() || slug(n);
      if (!ID_RE.test(fid)) return fail('id', ID_REFUSAL);
      const body: FolderInput = { id: fid, name: n, path: p, description, create: false };
      if (on) body.server = on;
      const g = gid.trim();
      if (g !== '') {
        if (!/^\d+$/.test(g)) return fail('gid', GID_REFUSAL);
        body.gid = Number(g);
      }
      if (!n) return fail('name', NAME_REFUSAL);
      req = async () => {
        const r = await unwrap<FolderCreated>(await api.POST('/api/folders', { body }));
        return { warnings: r.warnings || [], folder: r.folder };
      };
    } else {
      if (!n) return fail('name', NAME_REFUSAL);
      const body = { name: n, path: p, description };
      req = async () => {
        await unwrap(await api.PUT('/api/folders/{id}', { params: { path: { id: fid } }, body }));
        return { warnings: [] };
      };
    }
    setBusy(true);
    let ans: Saved;
    try {
      ans = await req();
    } catch (err) {
      setBusy(false);
      const r = shownRefusal(err);
      if (!r) return;
      const k = r.field as Field | undefined;
      const shown: Field[] = isNew ? ['name', 'id', 'server', 'path', 'description', 'gid'] : ['name', 'path', 'description'];
      if (k && shown.includes(k) && (k !== 'server' || workers.length > 0)) fail(k, r.text);
      else setRefusal(r.text);
      return;
    }
    toast.success(`Shared folder ${n} saved.`);
    void invalidateFolders(qc);
    setBusy(false);
    if (ans.warnings.length) {
      setWarnings(ans.warnings);
      setMode({ isNew: false, id: fid, created: ans.folder });
      return;
    }
    onClose();
  };

  return (
    <form
      data-fd-form=""
      noValidate
      autoComplete="off"
      className="flex min-w-0 flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="space-y-1">
        <Label htmlFor="fd-name">Name</Label>
        <Input
          id="fd-name"
          ref={nameRef}
          required
          maxLength={64}
          placeholder="Family photos"
          value={name}
          readOnly={readOnly}
          aria-invalid={errs.name ? true : undefined}
          aria-describedby={described('name')}
          onChange={(e) => setName(e.target.value)}
        />
        <FieldErr field="name" id={errId('name')} msg={errs.name} />
      </div>
      {isNew && workers.length > 0 ? (
        <div className="space-y-1">
          <Label htmlFor="fd-server">Server</Label>
          <select
            id="fd-server"
            className={CONTROL}
            style={{ minHeight: 'var(--pc-touch)' }}
            value={on}
            aria-invalid={errs.server ? true : undefined}
            aria-describedby={described('server', hintId('server'))}
            onChange={(e) => setServer(e.target.value)}
          >
            <option value="">the primary</option>
            {workers.map((w) => (
              <option key={w.id} value={w.id}>
                {(w.name || w.id) + ' (worker)'}
              </option>
            ))}
          </select>
          <p id={hintId('server')} className="text-xs text-text-muted">
            {SERVER_HINT}
          </p>
          <FieldErr field="server" id={errId('server')} msg={errs.server} />
        </div>
      ) : null}
      {isNew ? (
        <div className="space-y-1">
          <Label htmlFor="fd-id">Id</Label>
          <Input
            id="fd-id"
            ref={idRef}
            className="font-mono"
            maxLength={31}
            spellCheck={false}
            placeholder="family-photos"
            value={idValue}
            aria-invalid={errs.id ? true : undefined}
            aria-describedby={described('id', hintId('id'))}
            onChange={(e) => {
              setIdEdited(true);
              setIdText(e.target.value);
            }}
          />
          <p id={hintId('id')} className="text-xs text-text-muted">
            {ID_HINT}
          </p>
          <FieldErr field="id" id={errId('id')} msg={errs.id} />
        </div>
      ) : null}
      <PathCheck value={path} onChange={setPath} server={on} roots={roots} readOnly={readOnly} error={errs.path} inputRef={pathRef} />
      <div className="space-y-1">
        <Label htmlFor="fd-desc">Description</Label>
        <textarea
          id="fd-desc"
          rows={2}
          maxLength={500}
          className={CONTROL}
          value={desc}
          readOnly={readOnly}
          aria-invalid={errs.description ? true : undefined}
          aria-describedby={described('description')}
          onChange={(e) => setDesc(e.target.value)}
        />
        <FieldErr field="description" id={errId('description')} msg={errs.description} />
      </div>
      {isNew ? (
        <details ref={advanced} className="rounded border border-border px-3 py-2 text-sm">
          <summary className="cursor-pointer font-medium" style={{ minHeight: 'var(--pc-touch)', display: 'list-item', lineHeight: 'var(--pc-touch)' }}>
            Advanced: adopt an existing host group
          </summary>
          <div className="space-y-1 py-2">
            <Label htmlFor="fd-gid">Group id (gid)</Label>
            <Input
              id="fd-gid"
              ref={gidRef}
              inputMode="numeric"
              className="font-mono"
              spellCheck={false}
              placeholder={GID_PLACEHOLDER}
              value={gid}
              aria-invalid={errs.gid ? true : undefined}
              aria-describedby={described('gid', hintId('gid'))}
              onChange={(e) => setGid(e.target.value)}
            />
            <p id={hintId('gid')} className="text-xs text-text-muted">
              {GID_HINT}
            </p>
            <FieldErr field="gid" id={errId('gid')} msg={errs.gid} />
          </div>
        </details>
      ) : null}
      {!isNew && f ? <UsedBy folder={f} onGo={onClose} /> : null}
      <div data-fd-save-result="">
        {busy ? (
          <p role="status" className="text-sm text-text-muted">
            Saving…
          </p>
        ) : null}
        {refusal ? (
          <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
            {refusal}
          </p>
        ) : null}
        {warnings.length ? (
          <div role="status" data-fd-warnings="">
            <ul className="space-y-1 rounded border border-warn/60 px-3 py-2 text-sm text-warn-text">
              {warnings.map((w, i) => (
                <li key={i} className="flex items-start gap-2 [overflow-wrap:anywhere]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="min-w-0">{w}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
      <div className="mt-auto flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" data-fd-close="" onClick={onClose}>
          Cancel
        </Button>
        <Button write type="submit" data-fd-save="" disabled={busy}>
          Save
        </Button>
      </div>
    </form>
  );
}
