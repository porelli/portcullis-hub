'use client';

/**
 * <AddServerSheet kind sites onAdded onClose> (was web/servers.js's inline
 * add forms, addBody and fresh('add'); the Servers mockup's add_body): the
 * card's Add a server… / Add a cluster node…, in a sheet (full screen
 * below md), data-srv-add (a cluster node's also data-srv-kind="cluster-node").
 *
 * - Id (#srv-add-id, data-srv-add-id, "It never changes.", 32 characters,
 *   31 for a node) and Name (data-srv-add-name).
 * - A cluster node, under "Placement": Role, Class, Site (a datalist of the
 *   listed sites, #srv-add-sites), Ingress, Storage, Forwarded endpoint
 *   (optional) and the server notice (data-srv-server-notice). '' is the
 *   Hub's suggestion or default, and is left out of the body (addBody).
 * - A worker: the ./portcullis worker join line.
 * - The footer: the fresh line, Cancel and Add server / Add node
 *   (data-srv-act="add", the lock icon; off with READ_ONLY_REASON while
 *   impersonating, sending nothing).
 * - The click: an empty id says NO_ID under the field and opens nothing.
 *   Else useFreshThen() first thing in the click (no await before it: the
 *   sign-in window opens inside the click), then POST /api/servers
 *   {...addBody(form, kind), ...proof} through a mutation with gcTime 0,
 *   reset as soon as its answer is read. The answer goes once to onAdded
 *   (the section closes this sheet and opens <JoinCodeDialog>), then
 *   invalidateServers. A refusal stays in the sheet (role="alert"); a
 *   cancelled sign-in shows nothing. While a request is out the sheet
 *   doesn't close; an answer that arrives after it unmounted anyway is
 *   dropped (R19).
 */
import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Lock } from 'lucide-react';
import { api, unwrap } from '@portcullis/api';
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
  useMediaQuery,
} from '@portcullis/ui';
import { useFreshThen, type Proof } from '../../../lib/access/fresh';
import { SERVER_NOTICE, addBody, type AddForm, type AddRequest } from '../../../lib/hub-settings/servers/model';
import { invalidateServers } from '../../../lib/hub-settings/servers/queries';
import type { JoinAnswer } from './join-code-dialog';

export const NO_ID = 'Give the server an id.';
export const ID_HINT = 'It never changes.';
export const SITE_HINT = 'An existing site, or a new name to start one.';
export const PUBLIC_HINT =
  'Behind NAT, the first node of a site needs one: the router’s public address and the UDP port it forwards to this node’s UDP 51830. A cloud server needs none.';
export const NOTICE_TAIL =
  'The Hub suggests a server while the cluster has fewer than 3 healthy servers, at most 5, spread so no site holds a majority; storage nodes must be at the primary site (main).';
const FRESH_LINE = 'Adding a server needs a fresh sign-in. The sign-in window opens when you click ';

/** What the add answered: the section opens the join dialog with it. */
export interface Added {
  id: string;
  answer: JoinAnswer;
  node: boolean;
}

export interface AddServerSheetProps {
  kind: 'worker' | 'cluster-node';
  /** siteNames(page): the Site field's list. */
  sites: string[];
  onAdded: (a: Added) => void;
  onClose: () => void;
}

const SELECT =
  'flex h-10 w-full rounded border border-border bg-surface px-3 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50';

function Hint({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <p id={id} className="text-xs text-text-muted [overflow-wrap:anywhere]">
      {children}
    </p>
  );
}

type Choice = readonly [value: string, label: string];
const ROLES: readonly Choice[] = [
  ['', 'suggested (server)'],
  ['server', 'server'],
  ['agent', 'agent'],
];
const CLASSES: readonly Choice[] = [
  ['', 'home (default)'],
  ['cloud', 'cloud'],
  ['small', 'small'],
];
const YES_NO: readonly Choice[] = [
  ['', 'default'],
  ['true', 'yes'],
  ['false', 'no'],
];

export function AddServerSheet({ kind, sites, onAdded, onClose }: AddServerSheetProps) {
  const node = kind === 'cluster-node';
  const wide = useMediaQuery('(min-width: 768px)');
  const freshThen = useFreshThen();
  const qc = useQueryClient();
  const add = useMutation({
    gcTime: 0,
    mutationFn: async (body: AddRequest & Proof) =>
      // The old addBody's keys only (absent = the Hub's default): the Hub decodes strictly.
      unwrap<JoinAnswer>(await api.POST('/api/servers', { body })),
  });
  const ids = {
    name: React.useId(),
    idHint: React.useId(),
    idErr: React.useId(),
    role: React.useId(),
    cls: React.useId(),
    site: React.useId(),
    siteHint: React.useId(),
    ingress: React.useId(),
    storage: React.useId(),
    pub: React.useId(),
    pubHint: React.useId(),
  };
  const [form, setForm] = React.useState<AddForm>({});
  const [idErr, setIdErr] = React.useState(false);
  const [status, setStatus] = React.useState('');
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const live = React.useRef(true);
  React.useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const set = (k: keyof AddForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const v = e.target.value;
    if (k === 'id') setIdErr(false);
    setError('');
    setForm((f) => ({ ...f, [k]: v }));
  };

  const submit = () => {
    if (busy) return;
    const body = addBody(form, kind);
    if (!body.id) {
      setIdErr(true);
      return;
    }
    setError('');
    setBusy(true);
    // No await before freshThen(): the sign-in window opens inside the click.
    freshThen((p) => add.mutateAsync({ ...body, ...p }), { onStatus: (t) => live.current && setStatus(t) }).then(
      (answer) => {
        // Read once, then dropped from the mutation cache.
        add.reset();
        void invalidateServers(qc);
        // A late answer (this sheet unmounted mid-request, ruling R19) is
        // dropped: the code is never shown where nobody asked for it.
        if (!live.current) return;
        onAdded({ id: body.id, answer, node });
      },
      (err: unknown) => {
        add.reset();
        void invalidateServers(qc);
        if (!live.current) return;
        setBusy(false);
        setStatus('');
        setError(err instanceof Error ? err.message : String(err));
      }
    );
  };

  const select = (id: string, k: keyof AddForm, hook: string, label: string, choices: readonly Choice[]) => (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <select id={id} {...{ [hook]: '' }} className={SELECT} value={form[k] ?? ''} onChange={set(k)}>
        {choices.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <Sheet
      open
      onOpenChange={(o) => {
        if (!o && !busy) onClose();
      }}
    >
      <SheetContent
        side={wide ? 'right' : 'bottom'}
        className={cn(
          'flex flex-col gap-4 overflow-y-auto',
          wide ? cn('w-full!', node ? 'sm:max-w-[720px]!' : 'sm:max-w-[560px]!') : 'h-dvh max-h-dvh'
        )}
      >
        <SheetHeader className="pr-10 text-left">
          <SheetTitle>{node ? 'Add a cluster node' : 'Add a server'}</SheetTitle>
          <SheetDescription>{node ? 'Settings → Servers (Kubernetes)' : 'Settings → Servers'}</SheetDescription>
        </SheetHeader>
        <form
          data-srv-add=""
          {...(node ? { 'data-srv-kind': 'cluster-node' } : {})}
          className="flex min-w-0 flex-col gap-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
          }}
        >
          <div className="grid min-w-0 gap-4 sm:grid-cols-2">
            <div className="min-w-0 space-y-1">
              <Label htmlFor="srv-add-id">Id</Label>
              <Input
                id="srv-add-id"
                data-srv-add-id=""
                className="font-mono"
                placeholder={node ? 'n4' : 'nas'}
                maxLength={node ? 31 : 32}
                autoComplete="off"
                spellCheck={false}
                value={form.id ?? ''}
                aria-invalid={idErr ? true : undefined}
                aria-describedby={idErr ? `${ids.idHint} ${ids.idErr}` : ids.idHint}
                onChange={set('id')}
              />
              <Hint id={ids.idHint}>{ID_HINT}</Hint>
              {idErr ? (
                <p id={ids.idErr} role="alert" className="text-sm text-danger-text">
                  {NO_ID}
                </p>
              ) : null}
            </div>
            <div className="min-w-0 space-y-1">
              <Label htmlFor={ids.name}>Name</Label>
              <Input
                id={ids.name}
                data-srv-add-name=""
                placeholder={node ? 'Attic NUC' : 'Attic NAS'}
                maxLength={64}
                autoComplete="off"
                value={form.name ?? ''}
                onChange={set('name')}
              />
            </div>
          </div>
          {node ? (
            <section className="min-w-0 space-y-4" aria-labelledby={ids.role + '-h'}>
              <h3 id={ids.role + '-h'} className="text-sm font-semibold">
                Placement
              </h3>
              <div className="grid min-w-0 gap-4 sm:grid-cols-3">
                {select(ids.role, 'role', 'data-srv-add-role', 'Role', ROLES)}
                {select(ids.cls, 'class', 'data-srv-add-class', 'Class', CLASSES)}
                <div className="min-w-0 space-y-1">
                  <Label htmlFor={ids.site}>Site</Label>
                  <Input
                    id={ids.site}
                    data-srv-add-site=""
                    list="srv-add-sites"
                    className="font-mono"
                    placeholder="main"
                    maxLength={31}
                    autoComplete="off"
                    spellCheck={false}
                    value={form.site ?? ''}
                    aria-describedby={ids.siteHint}
                    onChange={set('site')}
                  />
                  <datalist id="srv-add-sites" data-srv-sites="">
                    {sites.map((n) => (
                      <option key={n} value={n} />
                    ))}
                  </datalist>
                  <Hint id={ids.siteHint}>{SITE_HINT}</Hint>
                </div>
                {select(ids.ingress, 'ingress', 'data-srv-add-ingress', 'Ingress', YES_NO)}
                {select(ids.storage, 'storage', 'data-srv-add-storage', 'Storage', YES_NO)}
              </div>
              <div className="min-w-0 space-y-1">
                <Label htmlFor={ids.pub}>Forwarded endpoint (optional)</Label>
                <Input
                  id={ids.pub}
                  data-srv-add-public=""
                  className="font-mono"
                  placeholder="203.0.113.7:51830"
                  maxLength={21}
                  autoComplete="off"
                  spellCheck={false}
                  value={form.public_endpoint ?? ''}
                  aria-describedby={ids.pubHint}
                  onChange={set('public_endpoint')}
                />
                <Hint id={ids.pubHint}>{PUBLIC_HINT}</Hint>
              </div>
              <div data-srv-server-notice="" className="flex items-start gap-2 rounded border border-warn/60 bg-warn/10 p-3 text-sm">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn-text" aria-hidden="true" />
                <p className="min-w-0">
                  <strong>{SERVER_NOTICE}</strong> {NOTICE_TAIL}
                </p>
              </div>
            </section>
          ) : (
            <p className="text-sm text-text-muted">
              You get a one-time join code for <Mono>./portcullis worker join</Mono> on the new server. It expires in 15 minutes.
            </p>
          )}
        </form>
        <p className="flex items-start gap-2 text-sm text-text-muted" role="status">
          <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{status || FRESH_LINE + (node ? 'Add node.' : 'Add.')}</span>
        </p>
        {error ? (
          <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
            {error}
          </p>
        ) : null}
        <div className="mt-auto flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button write type="button" data-srv-act="add" disabled={busy} onClick={submit}>
            <Lock className="h-4 w-4" aria-hidden="true" />
            {node ? 'Add node' : 'Add server'}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
