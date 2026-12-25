'use client';

/**
 * <SettingsTab id opt>: the instance page's Settings tab (the old
 * settings.js render / draw / bind), one <form data-ps-form noValidate>:
 *
 * - the section strip (desktop only) over the deliveries strip
 *   (data-ps-strip, *Retry* POSTs …/settings/retry and shows the run);
 * - the flash after a save (data-ps-flash: "Saved. Changed: …" and the
 *   save's warnings);
 * - the sign-in blocks (mode, template pick) and the public exceptions;
 * - the template's sections as cards ("General" for the options of no
 *   section when there are sections), an option with `requires` side by
 *   side with what it requires (the old sectionBody);
 * - the host ports;
 * - the sticky save bar.
 *
 * The draft (lib/settings/draft) lives in this component's state only:
 * never in the query cache, a URL or storage; Discard, a save and leaving
 * the tab drop it (typed secrets with it). The panel and the sign-in
 * choices are read when the tab opens, after a save, a Discard and a
 * Reload.
 *
 * The preview: POST …/settings/preview with body(d), DEBOUNCE_MS after the
 * last edit (a typed secret's too), right away when the panel is read. A
 * sequence number keeps only the newest answer; a save starting drops any
 * answer still in flight. Nothing a preview does disables or replaces the
 * bar's buttons.
 *
 * Refusals (an ApiError with a field, lib/settings/errors fieldKey) show
 * at their field, row or record field, and the bar says where ("Refused
 * (409): see Quota."); one without a field, or a 5xx, shows in the bar. A
 * 409 offers *Reload*, which reads the panel again and asks before it
 * drops the draft. Values that are no values yet (an editor's own error,
 * a row without a group, a stale saved row, a bad share token) block
 * Save with "Fix the marked values first.".
 *
 * `?opt=<key>` (the old #apps/<id>/settings/<key>) scrolls to
 * [data-opt="<key>"] and flashes it once; an unknown key says "No setting
 * <key>: showing all".
 */
import * as React from 'react';
import { ApiError, api, unwrap, type DeliveryReport, type InstanceSignIn, type OptionView, type Preview, type SaveResult, type SettingsPanel } from '@portcullis/api';
import { Skeleton, confirm, toast } from '@portcullis/ui';
import { useUsage } from '../../lib/apps/queries';
import { useLeaveGuard } from '../instance/leave-guard';
import { type Draft, body, bodyKey, changesText, effectText, initDraft, isDirty } from '../../lib/settings/draft';
import { PICK_KEY, PUBLIC_KEY, SIGNIN_KEY, barError, errorLabel, fieldKey, refusalText } from '../../lib/settings/errors';
import { changedLabel, fieldLabel, folderRefOf, recordLines } from '../../lib/settings/records';
import { type AssignSpec, useFolderAssign } from '../hub-settings/storage/folder-dialogs';
import { DEBOUNCE_MS } from '../../lib/settings/values';
import { DeliveriesStrip } from './deliveries-strip';
import { HostPorts } from './host-ports';
import { OptionBlock } from './option-block';
import { PublicExceptions } from './public-exceptions';
import { FIX_FIRST, SaveBar } from './save-bar';
import { type SectionLink, SectionNav } from './section-nav';
import { SignInMode } from './signin-mode';
import { SignInTemplate } from './signin-template';

/** A folder setting's note when its assignment couldn't open: the folder is gone. */
export const noFolderText = (id: string) => 'No shared folder ' + id + '.';
/** …or the folders couldn't be read (then the reason). */
export const FOLDERS_UNREAD = 'The shared folders couldn’t be loaded: ';

/** The stored value at address: an instance option's, or a record field's by its address (the old storedValue). */
function storedValue(d: Draft, address: string): unknown {
  const m = ADDRESS.exec(address);
  if (!m) return (d.panel.instance || {})[address];
  const v = d.records[m[1]!]?.views[m[2]!];
  return v && v.values ? v.values[m[3]!] : undefined;
}

type Loaded = { panel: SettingsPanel; signin?: InstanceSignIn; signinError: string };

/** GET …/settings and GET …/signin (a failed sign-in read shows in its block only). */
async function readPanel(id: string): Promise<Loaded> {
  const path = { params: { path: { id } } };
  const signin = api
    .GET('/api/instances/{id}/signin', path)
    .then((r) => unwrap<InstanceSignIn>(r))
    .then(
      (s) => ({ s, err: '' }),
      (e: unknown) => ({ s: undefined, err: e instanceof Error ? e.message : String(e) }),
    );
  const panel = await unwrap<SettingsPanel>(await api.GET('/api/instances/{id}/settings', path));
  const si = await signin;
  return { panel, signin: si.s, signinError: si.err };
}

const ADDRESS = /^([a-z][a-z0-9_]*)\/([a-z2-7]{8})\/([a-z][a-z0-9_]*)$/;

/** Whether a draft key still names something of d (a removed record's fields are gone). */
function live(d: Draft, key: string): boolean {
  const m = ADDRESS.exec(key);
  if (!m) return true;
  return (d.records[m[1]!]?.items || []).some((x) => x.id === m[2]);
}

function dropDead<T>(d: Draft, m: Record<string, T>): Record<string, T> {
  const dead = Object.keys(m).filter((k) => !live(d, k));
  if (!dead.length) return m;
  const out = { ...m };
  for (const k of dead) delete out[k];
  return out;
}

/** The old optionsHtml groups and sectionBody pairs. */
function sectionsOf(p: SettingsPanel): { title: string; items: OptionView[][] }[] {
  const opts = p.options || [];
  if (!opts.length) return [];
  const sections = p.sections || [];
  const groups: { title: string; opts: OptionView[] }[] = [];
  const loose = opts.filter((o) => !o.section || !sections.includes(o.section));
  if (loose.length) groups.push({ title: sections.length ? 'General' : '', opts: loose });
  for (const s of sections) {
    const os = opts.filter((o) => o.section === s);
    if (os.length) groups.push({ title: s, opts: os });
  }
  return groups.map((g) => {
    const placed = new Set<string>();
    const items: OptionView[][] = [];
    for (const o of g.opts) {
      if (placed.has(o.key)) continue;
      const pair = (o.requires || []).map((k) => g.opts.find((x) => x.key === k)).filter((x): x is OptionView => !!x && !placed.has(x.key));
      if (pair.length) {
        for (const x of [...pair, o]) placed.add(x.key);
        items.push([...pair, o]);
        continue;
      }
      // Required by a later option of this section: placed with it.
      if (g.opts.some((x) => x !== o && (x.requires || []).includes(o.key) && !placed.has(x.key))) continue;
      placed.add(o.key);
      items.push([o]);
    }
    return { title: g.title, items };
  });
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={title ? id + '-h' : undefined} className="min-w-0 scroll-mt-4">
      {title && (
        <h2 id={id + '-h'} tabIndex={-1} className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wider text-text-muted focus:outline-none">
          {title}
        </h2>
      )}
      <div className="min-w-0 divide-y divide-border rounded-lg border border-border bg-surface px-4">{children}</div>
    </section>
  );
}

type Refusal = { errors: Record<string, string>; bar: string; status: number };
const NO_REFUSAL: Refusal = { errors: {}, bar: '', status: 0 };

export function SettingsTab({ id, opt }: { id: string; opt?: string | null }) {
  const [loaded, setLoaded] = React.useState<Loaded | null>(null);
  const [loadError, setLoadError] = React.useState('');
  const [draft, setDraft] = React.useState<Draft | null>(null);
  // A new draft from the panel: the editors are new (half-typed text and typed secrets go).
  const [gen, setGen] = React.useState(0);
  const [invalid, setInvalidState] = React.useState<Record<string, string>>({});
  // A refused save stays (with its Reload offer) until Reload, Discard or a
  // save; a preview's refusal goes with the next preview that answers.
  const [saveRefusal, setSaveRefusal] = React.useState<Refusal>(NO_REFUSAL);
  const [previewRefusal, setPreviewRefusal] = React.useState<Refusal>(NO_REFUSAL);
  // Save was clicked while a value was marked: the bar says so while one is.
  const [blockedClick, setBlockedClick] = React.useState(false);
  const [preview, setPreview] = React.useState<{ key: string; p: Preview | null; error: string }>({ key: '', p: null, error: '' });
  const [saving, setSaving] = React.useState(false);
  const [flash, setFlash] = React.useState<{ changed: string[]; warnings: string[] } | null>(null);
  const [retrying, setRetrying] = React.useState(false);
  const [retryError, setRetryError] = React.useState('');
  const [folderNotes, setFolderNotes] = React.useState<Record<string, string>>({});
  const [optNote, setOptNote] = React.useState('');

  // The newest draft, for the timers and the handlers (kept in step after each draw).
  const draftRef = React.useRef<Draft | null>(null);
  React.useEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  // The marks as the parts reported them, at once (a preview or a save
  // reads them before React has drawn them).
  const invalidRef = React.useRef<Record<string, string>>({});
  const setInvalid = React.useCallback((fn: Record<string, string> | ((m: Record<string, string>) => Record<string, string>)) => {
    const next = typeof fn === 'function' ? fn(invalidRef.current) : fn;
    if (next === invalidRef.current) return;
    invalidRef.current = next;
    setInvalidState(next);
  }, []);
  const seq = React.useRef(0);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const savingRef = React.useRef(false);
  const alive = React.useRef(true);
  const fresh = React.useRef(false);
  const root = React.useRef<HTMLFormElement>(null);

  React.useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const usesMemory = !!loaded && (loaded.panel.options || []).some((o) => o.profile_memory);
  const usage = useUsage(usesMemory);

  /** A new draft of l: every edit, mark and refusal of the old one goes. */
  const adopt = React.useCallback(
    (l: Loaded) => {
      seq.current++;
      if (timer.current) clearTimeout(timer.current);
      fresh.current = true;
      setLoaded(l);
      setDraft(initDraft(l.panel, l.signin, id));
      setGen((g) => g + 1);
      setInvalid({});
      setSaveRefusal(NO_REFUSAL);
      setPreviewRefusal(NO_REFUSAL);
      setBlockedClick(false);
      setFolderNotes({});
      setPreview({ key: '', p: null, error: '' });
    },
    [id, setInvalid],
  );

  const load = React.useCallback(async () => {
    try {
      const l = await readPanel(id);
      if (!alive.current) return false;
      setLoadError('');
      adopt(l);
      return true;
    } catch (e) {
      if (!alive.current) return false;
      setLoadError(e instanceof Error ? e.message : String(e));
      return false;
    }
  }, [id, adopt]);

  // The tab opens: the panel is read.
  React.useEffect(() => {
    let on = true;
    readPanel(id).then(
      (l) => {
        if (!on) return;
        setLoadError('');
        adopt(l);
      },
      (e: unknown) => {
        if (on) setLoadError(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      on = false;
    };
  }, [id, adopt]);

  /** A refusal at its field (with the bar's "see …"), else in the bar. */
  const refusalOf = React.useCallback((err: unknown): Refusal => {
    const d = draftRef.current;
    const e = err instanceof ApiError ? err : new ApiError(err instanceof Error ? err.message : String(err), 0);
    const msg = refusalText(e);
    // A 5xx never names a field: the bar.
    const key = d && e.status < 500 ? fieldKey(e, d) : undefined;
    if (d && key) return { errors: { [key]: msg }, bar: barError(e, key, errorLabel(d, key)), status: e.status };
    return { errors: {}, bar: msg, status: e.status };
  }, []);

  const runPreview = React.useCallback(async () => {
    const d = draftRef.current;
    const n = ++seq.current;
    if (!d || Object.keys(invalidRef.current).length) return;
    const key = bodyKey(d);
    try {
      const p = await unwrap<Preview>(
        await api.POST('/api/instances/{id}/settings/preview', { params: { path: { id } }, body: body(d) }),
      );
      if (!alive.current || n !== seq.current) return;
      setPreviewRefusal(NO_REFUSAL);
      setPreview({ key, p, error: '' });
    } catch (err) {
      if (!alive.current || n !== seq.current) return;
      setPreview({ key: '', p: null, error: err instanceof Error ? err.message : String(err) });
      setPreviewRefusal(refusalOf(err));
    }
  }, [id, refusalOf]);

  // Every edit (a typed secret's too: bodyKey hides its text, the secrets
  // object is new) runs the preview DEBOUNCE_MS after the last; a new
  // draft from the panel runs it at once.
  const editKey = draft ? bodyKey(draft) : '';
  const secrets = draft ? draft.secrets : null;
  const blockedKeys = Object.keys(invalid).join('\u0001');
  React.useEffect(() => {
    if (!draftRef.current) return;
    if (timer.current) clearTimeout(timer.current);
    if (fresh.current) {
      // At once, once the parts have reported their marks (a stale saved
      // row is marked when it is drawn: then nothing is previewed).
      timer.current = setTimeout(() => {
        timer.current = null;
        fresh.current = false;
        void runPreview();
      }, 0);
      return;
    }
    timer.current = setTimeout(() => {
      timer.current = null;
      void runPreview();
    }, DEBOUNCE_MS);
  }, [editKey, secrets, blockedKeys, gen, runPreview]);

  const dispatch = React.useCallback((fn: (d: Draft) => Draft) => {
    if (savingRef.current) return;
    setDraft((d) => (d ? fn(d) : d));
  }, []);

  // A new pick clears the pick's refusal (the old pickChanged emptied
  // data-signin-pick-err on every change); other edits keep theirs.
  const pickNow = draft ? draft.signinTemplate : undefined;
  const lastPick = React.useRef(pickNow);
  React.useEffect(() => {
    if (lastPick.current === pickNow) return;
    lastPick.current = pickNow;
    const drop = (r: Refusal): Refusal => {
      if (!(PICK_KEY in r.errors)) return r;
      const errors = { ...r.errors };
      delete errors[PICK_KEY];
      return { ...r, errors };
    };
    setSaveRefusal(drop);
    setPreviewRefusal(drop);
  }, [pickNow]);

  const onInvalid = React.useCallback((key: string, msg: string | null) => {
    setInvalid((m) => {
      if ((m[key] || null) === msg) return m;
      const n = { ...m };
      if (msg) n[key] = msg;
      else delete n[key];
      return n;
    });
  }, [setInvalid]);

  const name = (draft && (draft.panel.name || draft.id)) || id;
  const dirty = !!draft && isDirty(draft);
  useLeaveGuard('settings:' + id, dirty, name);

  const save = async () => {
    const d = draftRef.current;
    if (!d || savingRef.current) return;
    if (timer.current) clearTimeout(timer.current);
    const b = body(d);
    if (!Object.keys(b).length) return;
    if (Object.keys(invalidRef.current).length) {
      setBlockedClick(true);
      return;
    }
    // A preview still in flight answers a body that is no longer the bar's.
    seq.current++;
    savingRef.current = true;
    setSaving(true);
    setSaveRefusal(NO_REFUSAL);
    try {
      const res = await unwrap<SaveResult>(await api.PUT('/api/instances/{id}/settings', { params: { path: { id } }, body: b }));
      if (!alive.current) return;
      const changed = (res.changed || []).map((k) => changedLabel(d, k));
      // The typed secrets go now, before the panel is read again; the saved
      // values stay shown (never the pre-save panel's) until load() adopts
      // the new panel. The editors remount: a secret field is emptied.
      setDraft({ ...d, secrets: {} });
      setGen((g) => g + 1);
      toast.success('Settings saved');
      if (await load()) {
        if (alive.current) setFlash({ changed, warnings: res.warnings || [] });
      } else if (alive.current) {
        // The saved values can't be shown: no stale panel, only why (the old render's failure).
        setDraft(null);
        setLoaded(null);
      }
    } catch (err) {
      if (!alive.current) return;
      setSaveRefusal(refusalOf(err));
      // The kept draft's preview was dropped by the save: ask again.
      void runPreview();
    } finally {
      savingRef.current = false;
      if (alive.current) setSaving(false);
    }
  };

  const discard = () => {
    const l = loaded;
    if (!l || savingRef.current) return;
    // At once: the typed secrets and half-typed text go; then the panel is read again.
    adopt(l);
    setFlash(null);
    void load();
  };

  const reload = async () => {
    if (draftRef.current && isDirty(draftRef.current)) {
      const ok = await confirm({
        title: 'Reload the settings?',
        body: 'Your unsaved changes here are lost.',
        cancelLabel: 'Keep my changes',
        confirmLabel: 'Reload',
        danger: true,
      });
      if (!ok) return;
    }
    setFlash(null);
    await load();
  };

  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    setRetryError('');
    try {
      const rep = await unwrap<DeliveryReport>(await api.POST('/api/instances/{id}/settings/retry', { params: { path: { id } } }));
      if (!alive.current) return;
      const units = { ...((draftRef.current?.panel.deliveries || {}).units || {}) };
      for (const u of rep.units || []) units[u.unit] = u;
      const deliveries = { units, pending: false };
      setDraft((d) => (d ? { ...d, panel: { ...d.panel, deliveries } } : d));
      setLoaded((l) => (l ? { ...l, panel: { ...l.panel, deliveries } } : l));
    } catch (err) {
      if (alive.current) setRetryError(err instanceof ApiError ? refusalText(err) : err instanceof Error ? err.message : String(err));
    } finally {
      if (alive.current) setRetrying(false);
    }
  };

  /** After an entry's save or clear: the panel's entries and deliveries (the draft is kept). */
  const entriesChanged = React.useCallback(async () => {
    try {
      const p = await unwrap<SettingsPanel>(await api.GET('/api/instances/{id}/settings', { params: { path: { id } } }));
      if (!alive.current) return;
      const patch = { entries: p.entries, deliveries: p.deliveries };
      setDraft((d) => (d ? { ...d, panel: { ...d.panel, ...patch } } : d));
      setLoaded((l) => (l ? { ...l, panel: { ...l.panel, ...patch } } : l));
    } catch {
      // The old lists stay.
    }
  }, [id]);

  // A folder choice is never a draft value (the Hub refuses folder values
  // through the save): it runs the assignment preview (the old
  // openFolderAssign) — chosen: add [{instance, key, subpath}] (the stored
  // subfolder kept for the same folder: Change… on it changes the
  // subfolder); left: remove [{instance, key}] of the stored folder. After
  // an apply the panel is read again; else the option stays as stored.
  const assign = useFolderAssign();
  const onFolder = React.useCallback(
    async (address: string, folder: string | null) => {
      const d = draftRef.current;
      if (!d) return;
      const ref = folderRefOf(storedValue(d, address));
      const from = d.panel.name || d.id;
      const setting = fieldLabel(d, address);
      let spec: AssignSpec;
      if (folder) spec = { folder, add: [{ instance: id, key: address, subpath: ref && ref.id === folder ? ref.sub : '' }], from, setting };
      else if (ref) spec = { folder: ref.id, remove: [{ instance: id, key: address }], from, setting };
      else return;
      setFolderNotes((m) => {
        if (!(address in m)) return m;
        const n = { ...m };
        delete n[address];
        return n;
      });
      const res = await assign(spec);
      if (!alive.current) return;
      if (res.applied) {
        await load();
        return;
      }
      const note = res.missing ? noFolderText(spec.folder) : res.error ? FOLDERS_UNREAD + res.error : '';
      if (note) setFolderNotes((m) => ({ ...m, [address]: note }));
    },
    [assign, id, load],
  );

  // ?opt=<key>: once the panel is shown, scroll to the option and flash it.
  const optDone = React.useRef('');
  const shown = !!draft;
  React.useEffect(() => {
    if (!shown || !opt || optDone.current === opt || !root.current) return;
    optDone.current = opt;
    const el = root.current.querySelector<HTMLElement>('[data-opt="' + CSS.escape(opt) + '"]');
    if (!el) {
      setOptNote('No setting ' + opt + ': showing all');
      return;
    }
    setOptNote('');
    el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    // A data attribute only (styled by [data-opt-flash] in styles.css): the
    // element's className stays React's.
    el.setAttribute('data-opt-flash', '');
    window.setTimeout(() => el.removeAttribute('data-opt-flash'), 2500);
  }, [shown, opt]);

  if (!draft || !loaded) {
    if (loadError) {
      return (
        <div role="alert" className="text-sm text-danger-text">
          Failed to load settings: {loadError}
        </div>
      );
    }
    return <Skeleton className="h-48" />;
  }

  const p = draft.panel;
  const current = preview.p && preview.key === editKey ? preview.p : null;
  // A removed record's refusals go with it (its fields' marks go as they unmount).
  const errors = dropDead(draft, { ...previewRefusal.errors, ...saveRefusal.errors });
  const blocked = Object.keys(invalid).length > 0;
  const barErr = saveRefusal.bar || previewRefusal.bar || (blockedClick && blocked ? FIX_FIRST : '');
  const stale = saveRefusal.status === 409 || (!saveRefusal.bar && previewRefusal.status === 409);
  const groups = sectionsOf(p);
  const nav: SectionLink[] = [{ id: 'ps-deliveries', title: 'Deliveries' }];
  nav.push({ id: 'ps-signin', title: 'Sign-in' });
  if (p.public_access) nav.push({ id: 'ps-public', title: 'Public exceptions' });
  // A card without a title (a template with no sections) has no link.
  groups.forEach((g, i) => g.title && nav.push({ id: 'ps-sec-' + i, title: g.title }));
  const ports = (p.port_definitions || []).length > 0;
  if (ports) nav.push({ id: 'ps-ports', title: 'Ports' });

  const blockProps = {
    id,
    draft,
    dispatch,
    errors,
    onInvalid,
    onFolder,
    folderNotes,
    saving,
    preview: preview.p,
    previewError: preview.error,
    usage: usage.data,
    onEntriesChanged: entriesChanged,
  };

  return (
    <form
      ref={root}
      data-ps-form=""
      noValidate
      aria-busy={saving ? 'true' : 'false'}
      className="flex min-w-0 flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {loadError && (
        <p role="alert" className="text-sm text-danger-text">
          Failed to load settings: {loadError}
        </p>
      )}
      {optNote && (
        <p data-opt-note="" className="text-sm text-text-muted">
          {optNote}
        </p>
      )}
      <SectionNav sections={nav} />
      <DeliveriesStrip id="ps-deliveries" deliveries={p.deliveries} retrying={retrying} error={retryError} onRetry={() => void retry()} />
      {flash && (
        <div data-ps-flash="" role="status" className="rounded-lg border border-success/40 bg-success/10 px-3 py-2 text-sm">
          <strong>Saved.</strong> {flash.changed.length ? 'Changed: ' + flash.changed.join(', ') + '.' : ''}
          {flash.warnings.map((w) => (
            <div key={w} className="text-warn-text">
              <span aria-hidden="true">⚠ </span>
              {w}
            </div>
          ))}
        </div>
      )}
      {/* While a save runs the options take no input (the old .ps-saving): text typed
          now would show in a field that the next Save doesn't send. */}
      <div key={gen} inert={saving} className="flex min-w-0 flex-col">
        <Section id="ps-signin" title="Sign-in">
          {p.sign_in && <SignInMode draft={draft} dispatch={dispatch} error={errors[SIGNIN_KEY]} />}
          <SignInTemplate draft={draft} signin={loaded.signin} signinError={loaded.signinError} dispatch={dispatch} error={errors[PICK_KEY]} />
        </Section>
        {p.public_access && (
          <Section id="ps-public" title="Public exceptions">
            <PublicExceptions draft={draft} dispatch={dispatch} error={errors[PUBLIC_KEY]} onInvalid={onInvalid} />
          </Section>
        )}
        {groups.map((g, i) => (
          <Section key={g.title + i} id={'ps-sec-' + i} title={g.title}>
            {g.items.map((item) =>
              item.length === 1 ? (
                <OptionBlock key={item[0]!.key} o={item[0]!} {...blockProps} />
              ) : (
                <div key={item.map((o) => o.key).join(' ')} data-ps-pair="" className="grid min-w-0 gap-x-6 md:grid-cols-2">
                  {item.map((o) => (
                    <OptionBlock key={o.key} o={o} {...blockProps} />
                  ))}
                </div>
              ),
            )}
          </Section>
        ))}
        {ports && (
          <Section id="ps-ports" title="Ports">
            <div className="py-3">
              <HostPorts draft={draft} dispatch={dispatch} errors={errors} />
            </div>
          </Section>
        )}
      </div>
      <SaveBar
        dirty={dirty}
        saving={saving}
        effect={effectText(draft, current)}
        records={recordLines(current)}
        changes={changesText(draft, current)}
        blocked={blocked}
        error={barErr}
        stale={stale}
        onDiscard={discard}
        onReload={() => void reload()}
      />
    </form>
  );
}
