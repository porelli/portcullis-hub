'use client';

/**
 * <SetupDialog template another onClose onCreated>: the setup form shown
 * before an instance first starts (Install… / Add instance; contract
 * §11.9; the old #setup-form in #inst-modal, web/index.html 4560–4990).
 *
 * A large dialog with a scrolling body and a fixed footer; on a phone a
 * sheet from the bottom to near the top, the footer stacked with Start on
 * top. Sections: Name (label, the id derived from it), Address (the domain
 * and 3b's <HostEditor> in its setup mode), Server (or Priority on
 * Kubernetes), Who can use it, Setup choices (3c's editors), the resource
 * warnings. Nothing starts until Start.
 *
 * A refusal shows next to its field (lib/setup/errors: the Hub's
 * structured field, never its text), nothing typed is lost and the focus
 * moves to the alert. While the create is sent the footer and × are
 * disabled: exactly one POST. On 202 onCreated takes over (<SetupRun>).
 */
import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, unwrap, type AsyncOp, type DirectoryView, type InstanceDefaults, type ManifestOption } from '@portcullis/api';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Mono,
  cn,
  useMediaQuery,
} from '@portcullis/ui';
import { useCatalog, useDirectory, useInstances, useRuntime, useUsage } from '../../lib/apps/queries';
import { appName, initials } from '../../lib/apps/model';
import { useServers } from '../../lib/instance/queries';
import { usableServers } from '../../lib/instance/servers';
import type { HostDomain } from '../../lib/instance/hosts';
import {
  PRIORITIES,
  deriveId,
  fillSubs,
  groupsWording,
  idShapeProblem,
  requestBody,
  serverOptionText,
  setupDomainText,
  setupHostRows,
  setupProblems,
  smallRules,
  type SetupCtx,
  type SetupValues,
} from '../../lib/setup/model';
import { serverShown, slotOf } from '../../lib/setup/errors';
import { hostFree, setupNeedsUsage, setupWarnings } from '../../lib/setup/resources';
import { canonical } from '../../lib/settings/values';
import { AppLogo } from '../apps/app-logo';
import { HostEditor } from '../instance/host-editor';
import { Editor } from '../settings/editors/editor';
import { MemoryHint } from '../settings/editors/memory-hint';
import { OptionField, type Reading } from '../settings/editors/option-field';
import { Pick, type PickItem } from '../settings/editors/pick';

export interface SetupCreated {
  instance: string;
  opId: string;
  start: boolean;
  name: string;
  priority: string;
}

export interface SetupDialogProps {
  template: string;
  another: boolean;
  onClose: () => void;
  /** The Hub took the create (202). */
  onCreated: (c: SetupCreated) => void;
}

/** The debounce of the defaults refresh after the label, the domain or the server changes. */
export const DEFAULTS_DEBOUNCE_MS = 250;

const NOTHING_STARTS = 'Nothing starts until you press Start.';

/** usersGroupChoices: the directory's groups a users group may be (no built-in, administrator or permission group). */
export function usersGroupChoices(d: DirectoryView | null | undefined): PickItem[] {
  const perms = new Set(Object.values((d && d.permissions) || {}));
  return ((d && d.groups) || []).filter((g) => !g.builtin && !g.admin && !perms.has(g.name)).map((g) => ({ value: g.name }));
}

function defaultsKey(tid: string, id: string, domain: string) {
  return ['instance-defaults', tid, id, domain] as const;
}

async function readDefaults(tid: string, id: string, domain: string): Promise<InstanceDefaults> {
  const query: { template: string; id?: string; domain?: string } = { template: tid, id };
  if (domain) query.domain = domain;
  return unwrap<InstanceDefaults>(await api.GET('/api/instances/defaults', { params: { query } }));
}

/** The setup values each option starts with: its default, canonical (the old setupDefault). */
function initialSetup(opts: ManifestOption[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const o of opts) {
    const v = canonical(o, o.default);
    if (v !== null && v !== undefined) out[o.key] = v;
  }
  return out;
}

/** The form's slot named slot (none: the form doesn't draw that field). */
function slotEl(box: HTMLElement | null, slot: string): HTMLElement | null {
  if (!box) return null;
  return Array.from(box.querySelectorAll<HTMLElement>('[data-setup-err]')).find((e) => e.getAttribute('data-setup-err') === slot) || null;
}

/** One refusal slot: data-setup-err="<slot>", an inline alert. */
function ErrSlot({ slot, msg }: { slot: string; msg?: string }) {
  return (
    <div
      data-setup-err={slot}
      role="alert"
      tabIndex={-1}
      hidden={!msg}
      className="text-sm text-danger-text focus:outline-none"
    >
      {msg || ''}
    </div>
  );
}

function Section({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn('flex min-w-0 flex-col gap-2 border-t border-border pt-4 first:border-t-0 first:pt-0', className)}>
      <h3 className="font-semibold">{title}</h3>
      {children}
    </section>
  );
}

const hint = 'text-xs text-text-muted';
const selectCls =
  'h-10 w-full min-w-0 rounded border border-border bg-surface px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus';

export function SetupDialog({ template: tid, another, onClose, onCreated }: SetupDialogProps) {
  const wide = useMediaQuery('(min-width: 768px)');
  const qc = useQueryClient();
  const catalog = useCatalog();
  const runtime = useRuntime();
  const servers = useServers();
  const instances = useInstances();
  const t = catalog.data ? catalog.data[tid] : undefined;
  const usage = useUsage(!!t && setupNeedsUsage(t));

  const m = t ? t.manifest : undefined;
  const auth = (m && m.auth) || ({} as NonNullable<NonNullable<typeof m>['auth']>);
  const first = !another || !m || m.instances !== 'multi';
  const app = appName(tid, catalog.data);
  const setupOptions = React.useMemo(() => ((m && m.settings && m.settings.options) || []).filter((o) => o.setup), [m]);

  // ── the values ──
  const [label, setLabel] = React.useState('');
  const [idText, setId] = React.useState('');
  const [idEdited, setIdEdited] = React.useState(false);
  const [domain, setDomain] = React.useState('');
  const [subs, setSubs] = React.useState<Record<string, string>>({});
  const [edited, setEdited] = React.useState<Record<string, boolean>>({});
  const [server, setServer] = React.useState('');
  const [priority, setPriority] = React.useState('normal');
  const [mode, setMode] = React.useState<'new' | 'existing'>('new');
  const [users, setUsers] = React.useState('');
  const [admins, setAdmins] = React.useState('');
  // null: no choice edited yet (the defaults).
  const [setup, setSetup] = React.useState<Record<string, unknown> | null>(null);
  const [bad, setBad] = React.useState<Record<string, string>>({});
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false);
  const busyRef = React.useRef(false);
  const boxRef = React.useRef<HTMLDivElement>(null);
  const optBoxes = React.useRef<Record<string, HTMLDivElement | null>>({});
  const focusSlot = React.useRef<string | null>(null);
  const labelRef = React.useRef<HTMLInputElement>(null);

  // The first instance keeps the template id (the catalog may answer after the dialog opened);
  // the setup choices start at their defaults until one is edited.
  const id = first ? tid : idText;
  const setupNow = setup ?? initialSetup(setupOptions);

  // ── the defaults refresh (GET /api/instances/defaults), 250 ms after a change ──
  const qId = idShapeProblem(id.trim(), tid) ? '' : id.trim();
  const [params, setParams] = React.useState({ id: qId, domain });
  React.useEffect(() => {
    if (params.id === qId && params.domain === domain) return;
    const timer = setTimeout(() => setParams({ id: qId, domain }), DEFAULTS_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // server: the old form re-read its defaults when it changed too.
  }, [qId, domain, server, params]);
  const defaults = useQuery({
    queryKey: defaultsKey(tid, params.id, params.domain),
    queryFn: () => readDefaults(tid, params.id, params.domain),
    placeholderData: (prev) => prev,
    staleTime: 0,
  });
  const d = defaults.data;
  const routers = React.useMemo(() => (d ? d.routers || [] : []), [d]);
  const domains: HostDomain[] = React.useMemo(
    () => (d ? (d.domains || []).map((x) => ({ name: x.name, main: x.main, state: x.state, assignable: x.assignable })) : []),
    [d]
  );
  const shownDomain = domain || (domains.find((x) => x.main) || domains[0] || { name: '' }).name;
  // A new answer re-fills the hostnames the admin didn't type (only a new
  // answer: an edit never re-reads them). Adjusted while rendering, not in an effect.
  const [applied, setApplied] = React.useState<InstanceDefaults | undefined>(undefined);
  if (d && d !== applied) {
    setApplied(d);
    if (!domain && shownDomain) setDomain(shownDomain);
    setSubs((s) => fillSubs(s, edited, (d.routers || []).map((r) => r.router), d.hosts || {}, shownDomain));
  }

  const servList = usableServers(servers.data);
  const kube = !!runtime.data && runtime.data.runtime === 'kubernetes';
  const taken = React.useMemo(() => new Set((instances.data || []).map((i) => i.id)), [instances.data]);
  const hostRows = React.useMemo(() => setupHostRows(routers, app), [routers, app]);

  const ctx: SetupCtx = {
    tid,
    another,
    first,
    access: !!auth.access_group,
    admin: !!auth.admin_group,
    accessName: auth.access_group || '',
    adminName: auth.admin_group || '',
    setupOptions,
    hostRows,
    domains,
    kube,
    servers: servList,
    taken,
  };
  const values: SetupValues = {
    label: label.trim(),
    id: id.trim(),
    idEdited,
    domain: shownDomain,
    subs,
    server,
    priority,
    mode,
    users: users.trim(),
    admins: admins.trim(),
    setup: setupNow,
    bad,
  };
  const rules = smallRules(ctx, values);
  const wording = groupsWording(ctx, values);
  const showServer = serverShown(ctx);
  const dir = useDirectory(mode === 'existing' && ctx.access);
  const userItems = dir.data ? usersGroupChoices(dir.data) : undefined;
  const warnings = t ? setupWarnings(t, hostFree(usage.data)) : [];

  // ── errors ──
  const clear = (slot: string) =>
    setErrors((e) => {
      if (!(slot in e)) return e;
      const n = { ...e };
      delete n[slot];
      return n;
    });
  React.useEffect(() => {
    const s = focusSlot.current;
    if (!s) return;
    const el = slotEl(boxRef.current, s) || slotEl(boxRef.current, 'general');
    // A render that commits before the refusal's own (the slot still
    // hidden: a hidden element can't take the focus) keeps the request
    // for the render that shows it.
    if (!el || el.hidden) return;
    focusSlot.current = null;
    el.focus();
    el.scrollIntoView?.({ block: 'nearest' });
  });
  const show = (e: Record<string, string>) => {
    // A slot the form doesn't draw: the general one.
    const placed: Record<string, string> = {};
    for (const [k, msg] of Object.entries(e)) {
      const key = slotEl(boxRef.current, k) ? k : 'general';
      placed[key] = placed[key] ? placed[key] + '; ' + msg : msg;
    }
    setErrors(placed);
    const order = ['general', 'label', 'id', 'hosts', 'server', 'users', 'admins', 'groups', ...setupOptions.map((o) => 'setup:' + o.key)];
    focusSlot.current = order.find((k) => k in placed) || Object.keys(placed)[0] || null;
  };

  // ── edits ──
  const onLabel = (v: string) => {
    clear('label');
    setLabel(v);
    if (!first && !idEdited) setId(deriveId(v, tid));
  };
  const onId = (v: string) => {
    clear('id');
    const on = v.trim() !== '';
    setIdEdited(on);
    // Cleared: derived from the label again at once.
    setId(on ? v : deriveId(label, tid));
  };
  const onSetup = (o: ManifestOption, r: Reading) => {
    clear('setup:' + o.key);
    setBad((b) => {
      const n = { ...b };
      if (r.error !== undefined) n[o.key] = r.error;
      else delete n[o.key];
      return n;
    });
    setSetup((s) => {
      const n = { ...(s ?? initialSetup(setupOptions)) };
      if (r.error !== undefined || r.empty) delete n[o.key];
      else n[o.key] = r.value;
      return n;
    });
  };

  // ── Start / Save without starting ──
  const submit = async (start: boolean) => {
    if (busyRef.current) return;
    busyRef.current = true;
    // The focus leaves what is about to be disabled (a field, a refusal
    // inside the fieldset, the footer) for the form's box: a focused
    // element that turns disabled loses the focus, and the dialog's focus
    // trap would then put it back late, over the refusal's.
    boxRef.current?.focus({ preventScroll: true });
    setBusy(true);
    let sent = false;
    try {
      // The address as the Hub derives it for the id now (a pending refresh would answer after the read).
      let subsNow = subs;
      let domNow = shownDomain;
      let rows = hostRows;
      let doms = domains;
      try {
        const fresh = await qc.fetchQuery({
          queryKey: defaultsKey(tid, qId, domain),
          queryFn: () => readDefaults(tid, qId, domain),
        });
        doms = (fresh.domains || []).map((x) => ({ name: x.name, main: x.main, state: x.state, assignable: x.assignable }));
        domNow = domain || (doms.find((x) => x.main) || doms[0] || { name: '' }).name;
        rows = setupHostRows(fresh.routers || [], app);
        subsNow = fillSubs(subs, edited, rows.map((r) => r.router), fresh.hosts || {}, domNow);
        setSubs(subsNow);
      } catch {
        /* the last answer stands; the Hub checks again */
      }
      const blank: Record<string, boolean> = {};
      for (const o of setupOptions) {
        const box = optBoxes.current[o.key];
        const num = box?.querySelector<HTMLInputElement>('[data-part="num"]');
        const unl = box?.querySelector<HTMLInputElement>('[data-part="unl"]');
        blank[o.key] = !!num && num.value.trim() === '' && !(unl && unl.checked);
      }
      const c: SetupCtx = { ...ctx, hostRows: rows, domains: doms };
      const v: SetupValues = { ...values, domain: domNow, subs: subsNow, blank };
      const problems = setupProblems(c, v);
      if (Object.keys(problems).length) {
        show(problems);
        return;
      }
      setErrors({});
      let op: AsyncOp;
      try {
        op = await unwrap<AsyncOp>(await api.POST('/api/instances', { body: requestBody(c, v) }));
      } catch (err) {
        show({ [slotOf(err, c)]: err instanceof Error ? err.message : String(err) });
        return;
      }
      sent = true;
      onCreated({
        instance: op.instance || v.id,
        opId: op.op_id,
        start,
        name: app + ' · ' + (v.label || v.id),
        priority: kube ? v.priority : '',
      });
    } finally {
      if (!sent) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  };

  const generalMsg = errors.general ? 'Not created: ' + errors.general : '';
  const title = 'Set up ' + app + (another ? ' (another instance)' : '');
  const sub = [app, t && t.category_label, t && t.source ? 'from ' + t.source : ''].filter(Boolean).join(' · ');
  const close = () => {
    if (!busyRef.current) onClose();
  };
  const footerBtn = 'w-full md:w-auto';

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        id="inst-modal"
        closeProps={{ 'data-inst-close': '1', disabled: busy }}
        onEscapeKeyDown={(e) => busyRef.current && e.preventDefault()}
        onInteractOutside={(e) => busyRef.current && e.preventDefault()}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          labelRef.current?.focus();
        }}
        // cn doesn't merge classes: DialogContent's own grid, w-full, max-w-lg,
        // p-6 and centring stay in the list, so each override is important
        // (as the op sheet's), else the grid never shrinks the body and the
        // footer falls below the screen.
        className={cn(
          'flex! max-w-none! flex-col gap-0! p-0!',
          wide
            ? 'max-h-[90dvh] w-[min(46rem,calc(100vw-2rem))]!'
            : 'top-auto! bottom-0 left-0! h-[calc(100dvh-1.5rem)] w-full translate-x-0! translate-y-0! rounded-b-none'
        )}
      >
        <div id="inst-modal-box" ref={boxRef} tabIndex={-1} className="flex min-h-0 flex-1 flex-col focus:outline-none">
          <div className="flex items-start gap-3 border-b border-border p-4 pr-14">
            <AppLogo template={tid} initials={initials(app)} logo={!!(t && t.logo_url)} />
            <div className="min-w-0">
              <DialogTitle className="leading-snug">{title}</DialogTitle>
              <DialogDescription className="mt-1">{sub}</DialogDescription>
            </div>
          </div>
          <form
            id="setup-form"
            autoComplete="off"
            noValidate
            onSubmit={(e) => e.preventDefault()}
            className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4"
          >
            {/* Busy (Start reads the values, then sends them): nothing can be
                edited, so nothing typed meanwhile is lost or overwritten. */}
            <fieldset disabled={busy} data-setup-fields="" className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
            <ErrSlot slot="general" msg={generalMsg} />

            <Section title="Name">
              <label htmlFor="setup-label" className="text-sm font-medium">
                Label
              </label>
              <Input
                ref={labelRef}
                type="text"
                id="setup-label"
                data-setup-label=""
                value={label}
                spellCheck={false}
                maxLength={64}
                placeholder="e.g. Family"
                aria-required="true"
                aria-invalid={errors.label ? true : undefined}
                onChange={(e) => onLabel(e.target.value)}
              />
              <ErrSlot slot="label" msg={errors.label} />
              <small className={hint}>
                Required. People see it as “{app} · &lt;label&gt;” in the portal and My apps; change it any time.
              </small>
              <label htmlFor="setup-id" className="text-sm font-medium">
                Instance id
              </label>
              <Input
                type="text"
                id="setup-id"
                data-setup-id=""
                value={id}
                spellCheck={false}
                maxLength={31}
                readOnly={first}
                placeholder={first ? undefined : tid + '-…'}
                aria-invalid={errors.id ? true : undefined}
                className={cn('font-mono', first && 'bg-surface-2 text-text-muted')}
                onChange={(e) => !first && onId(e.target.value)}
              />
              <ErrSlot slot="id" msg={errors.id} />
              <div data-setup-warn="id" role="status" hidden={!rules.idTaken} className="text-sm text-warn-text">
                {rules.idTaken || ''}
              </div>
              <small className={hint}>
                {first ? (
                  <>
                    <span aria-hidden="true">🔒 </span>The first instance of {app} keeps the app&apos;s id.
                  </>
                ) : (
                  "Derived from the label; edit it now if you like: it can't change once the instance exists (it names the compose project, the volumes and the Keycloak client)."
                )}
              </small>
            </Section>

            <Section title="Address">
              <div data-setup-hosts="" className="flex min-w-0 flex-col gap-3">
                {!d ? (
                  defaults.error ? (
                    <p role="alert" className="text-sm text-danger-text">
                      The address can&apos;t be read right now: {defaults.error.message}
                    </p>
                  ) : (
                    <p className="text-sm text-text-muted">Loading…</p>
                  )
                ) : !routers.length ? (
                  t && t.mail_provider ? (
                    <p className="text-sm text-text-muted" data-managed-by-portcullis="">
                      Managed by Portcullis: {app} serves no hostnames of its own; mail is managed in Settings → Mail.
                    </p>
                  ) : (
                    <p className="text-sm text-text-muted">No web page: {app} serves no hostnames.</p>
                  )
                ) : (
                  <>
                    <div className="grid gap-1 sm:grid-cols-[8rem_minmax(0,1fr)] sm:items-center sm:gap-x-3">
                      <label htmlFor="setup-domain" className="text-sm font-medium">
                        Domain
                      </label>
                      <select
                        id="setup-domain"
                        data-setup-domain=""
                        className={selectCls}
                        value={shownDomain}
                        aria-invalid={errors.hosts ? true : undefined}
                        onChange={(e) => {
                          clear('hosts');
                          setDomain(e.target.value);
                        }}
                      >
                        {domains.map((x) => (
                          <option key={x.name} value={x.name} disabled={!x.assignable}>
                            {setupDomainText(x)}
                          </option>
                        ))}
                      </select>
                      <small className={cn(hint, 'sm:col-start-2')}>
                        The main domain or an added domain that is ready (Settings → Network → Domains).
                      </small>
                    </div>
                    <HostEditor
                      id="setup-hosts-editor"
                      rows={hostRows}
                      domains={domains}
                      value={subs}
                      existing={false}
                      sub={{ domain: shownDomain }}
                      invalid={!!errors.hosts}
                      onChange={(next) => {
                        clear('hosts');
                        const ed = { ...edited };
                        for (const r of Object.keys(next)) if (next[r] !== subs[r]) ed[r] = true;
                        setEdited(ed);
                        setSubs(next);
                      }}
                    />
                  </>
                )}
              </div>
              <ErrSlot slot="hosts" msg={errors.hosts} />
            </Section>

            {kube ? (
              <Section title="Priority">
                <label htmlFor="setup-priority" className="text-sm font-medium">
                  Priority
                </label>
                <select
                  id="setup-priority"
                  data-setup-priority=""
                  className={selectCls}
                  value={priority}
                  onChange={(e) => setPriority(e.target.value)}
                >
                  {PRIORITIES.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
                <small className={hint}>
                  Kubernetes: which apps keep running first when the cluster is short of room. Change it, and where it runs,
                  later under Availability.
                </small>
              </Section>
            ) : (
              showServer && (
                <Section title="Server">
                  <label htmlFor="setup-server" className="text-sm font-medium">
                    Server
                  </label>
                  <select
                    id="setup-server"
                    data-setup-server=""
                    className={selectCls}
                    value={server}
                    aria-invalid={errors.server ? true : undefined}
                    onChange={(e) => {
                      clear('server');
                      setServer(e.target.value);
                    }}
                  >
                    {servList.map((s) => (
                      <option key={s.id} value={s.id === 'primary' ? '' : s.id}>
                        {serverOptionText(s)}
                      </option>
                    ))}
                  </select>
                  <ErrSlot slot="server" msg={errors.server} />
                  <small className={hint}>
                    Apps that need the primary (AI pages, VPN providers, core volumes…) are refused on a worker, with the reason.
                  </small>
                </Section>
              )
            )}

            {(ctx.access || ctx.admin) && (
              <Section title="Who can use it">
                <fieldset className="flex min-w-0 flex-col gap-2" aria-label="Who can use it">
                  <label className="flex items-start gap-2" style={{ minHeight: 'var(--pc-touch)' }}>
                    <input
                      type="radio"
                      name="setup-groups"
                      value="new"
                      data-setup-groups-mode=""
                      checked={mode === 'new'}
                      className="mt-1"
                      onChange={() => {
                        clear('groups');
                        setMode('new');
                      }}
                    />
                    <span className="min-w-0">
                      New groups from the label
                      <small data-setup-derived="" className={cn(hint, 'block')}>
                        {wording.parts.map((p, i) => (p.mono ? <Mono key={i}>{p.text}</Mono> : <React.Fragment key={i}>{p.text}</React.Fragment>))}
                      </small>
                    </span>
                  </label>
                  <label className="flex items-center gap-2" style={{ minHeight: 'var(--pc-touch)' }}>
                    <input
                      type="radio"
                      name="setup-groups"
                      value="existing"
                      data-setup-groups-mode=""
                      checked={mode === 'existing'}
                      onChange={() => {
                        clear('groups');
                        setMode('existing');
                      }}
                    />
                    Existing groups
                  </label>
                </fieldset>
                <div data-setup-existing="" className="flex min-w-0 flex-col gap-2 pl-6">
                  {ctx.access && (
                    <>
                      <label htmlFor="setup-users" className="text-sm font-medium">
                        Users
                      </label>
                      <Pick
                        kind="group"
                        id="setup-users"
                        data-setup-group="users"
                        label="Users"
                        placeholder="a group"
                        className="font-mono"
                        value={users}
                        items={userItems}
                        disabled={mode !== 'existing'}
                        aria-invalid={errors.users ? true : undefined}
                        onChange={(v) => {
                          clear('users');
                          setUsers(v);
                        }}
                      />
                      <ErrSlot slot="users" msg={errors.users} />
                      <small className={hint}>Not a built-in, administrator or permission group.</small>
                    </>
                  )}
                  {ctx.admin && (
                    <>
                      <label htmlFor="setup-admins" className="text-sm font-medium">
                        Admins
                      </label>
                      <Pick
                        kind="group"
                        id="setup-admins"
                        data-setup-group="admins"
                        label="Admins"
                        placeholder="a group, e.g. lldap_admin"
                        className="font-mono"
                        value={admins}
                        disabled={mode !== 'existing'}
                        aria-invalid={errors.admins ? true : undefined}
                        onChange={(v) => {
                          clear('admins');
                          setAdmins(v);
                        }}
                      />
                      <ErrSlot slot="admins" msg={errors.admins} />
                      <small className={hint}>Any existing group.</small>
                    </>
                  )}
                  <p className="text-sm text-text-muted">{wording.note}</p>
                </div>
                <ErrSlot slot="groups" msg={errors.groups} />
              </Section>
            )}

            {setupOptions.length > 0 && (
              <Section title="Setup choices">
                {setupOptions.map((o) => {
                  const slot = 'setup:' + o.key;
                  return (
                    <div
                      key={o.key}
                      data-setup-opt={o.key}
                      ref={(el) => {
                        optBoxes.current[o.key] = el;
                      }}
                      className="min-w-0"
                    >
                      {/* The lock is said once, in full, below the editor (the old setup form's words). */}
                      <OptionField o={{ ...o, fixed_after_start: false, label: o.label || o.key }}>
                        <Editor
                          o={{ ...o, label: o.label || o.key }}
                          where="setup"
                          value={o.key in setupNow ? setupNow[o.key] : null}
                          onChange={(r) => onSetup(o, r)}
                        />
                        {o.fixed_after_start ? (
                          <span data-setup-lock="" className="text-sm text-text-muted">
                            <span aria-hidden="true">🔒 </span>fixed after the first start (changing it would mean moving the data)
                          </span>
                        ) : (
                          <small className={hint}>Change it any time in Settings.</small>
                        )}
                        {o.profile_memory && <MemoryHint o={o} usage={usage.data} />}
                      </OptionField>
                      <ErrSlot slot={slot} msg={errors[slot]} />
                    </div>
                  );
                })}
              </Section>
            )}

            {warnings.length > 0 && (
              <section className="flex flex-col gap-1">
                {warnings.map((w) => (
                  <p key={w} data-setup-resource-warn="" className="text-sm text-warn-text">
                    <span aria-hidden="true">⚠ </span>
                    {w}
                  </p>
                ))}
              </section>
            )}
            </fieldset>
          </form>
          <div
            data-setup-footer=""
            className="flex flex-col-reverse gap-2 border-t border-border bg-surface p-4 md:flex-row md:items-center md:justify-end"
          >
            <span className="text-sm text-text-muted md:mr-auto">{NOTHING_STARTS}</span>
            <Button type="button" variant="outline" size="lg" className={footerBtn} data-inst-close="1" disabled={busy} onClick={close}>
              Cancel
            </Button>
            <Button
              write
              type="button"
              variant="outline"
              size="lg"
              className={footerBtn}
              data-setup-go="save"
              disabled={busy}
              aria-busy={busy || undefined}
              onClick={() => void submit(false)}
            >
              Save without starting
            </Button>
            <Button
              write
              type="button"
              size="lg"
              className={footerBtn}
              data-setup-go="start"
              disabled={busy}
              aria-busy={busy || undefined}
              onClick={() => void submit(true)}
            >
              Start
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
