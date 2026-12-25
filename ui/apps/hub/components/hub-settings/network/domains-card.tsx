'use client';

/**
 * <DomainsCard link?> (was index.html's loadDomains; Network mockup,
 * Domains): Settings → Network's first card (id "domains").
 *
 * - Desktop: a table of Domain, DNS provider, Records, HTTPS certificate
 *   until, State and the actions. The first row is the main domain
 *   (session.domain), read-only: the "main domain" badge, its line, "on
 *   the server", and DNS (data-domain-dns-main) opening <MainDNSSheet>;
 *   no menu, Fix or token. Each added domain: its name, last_error under
 *   it (text, wrapping), the provider, Records ok / not ok, the
 *   certificate's date ("—" when none), the state, then DNS
 *   (data-domain-dns, aria-expanded) toggling its detail row
 *   (data-dns-row, <DNSPlan> mounted only while open) and <DomainMenu>.
 *   The table is the ui kit's Table, not DataTable: a domain's detail row
 *   sits right under it, which DataTable can't draw.
 * - Below md: stacked cards as drawn; DNS… opens the plan as a sheet.
 * - The domains service down (Review Focus 2): the danger note, the last
 *   known rows without actions and no Add a domain…; with `disabled`, the
 *   service's error alone and no main-domain DNS. Any other failed read:
 *   <SectionError> with Try again.
 * - link (the section's deep links, read once): add opens the Add sheet
 *   filled in; token opens the Replace sheet for that domain and flashes
 *   its row (data-flash, 2 s), or says "No added domain <name>." here (not
 *   a toast). While the service is down or the read failed, neither opens
 *   anything and the card says LINK_DOWN instead.
 */
import * as React from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, Globe, Info, Plus, X } from 'lucide-react';
import type { DomainView } from '@portcullis/api';
import {
  Badge,
  Button,
  Mono,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  cn,
  useMediaQuery,
  useSession,
} from '@portcullis/ui';
import { domainState } from '../../../lib/hub-settings/network/model';
import { useDomains } from '../../../lib/hub-settings/network/queries';
import { useHubTime } from '../../../lib/time/hub-time';
import { SectionError } from '../../access/section-error';
import { SettingsCard } from '../settings-card';
import { AddDomainSheet, type AddInit } from './add-domain-sheet';
import { sheetClass } from './cred-form';
import { DNSPlan } from './dns-plan';
import { DomainMenu } from './domain-menu';
import { MainDNSSheet } from './main-dns-sheet';
import { RemoveDomainDialog } from './remove-domain';
import { ReplaceTokenSheet } from './replace-token-sheet';

/** The section's deep links (?add=&provider=, ?token=), read once. */
export type DomainsLink = { add: { name: string; provider: string | null } } | { token: string };

export const DOWN_TEXT =
  "The domains service isn't answering (503): showing the last known status. New hostnames on these domains are refused until it answers.";
export const DOMAINS_FOOT =
  "A domain receives hostnames once its records are OK and its certificate is valid. DNS provider tokens are write-only: they go to core's domains service and are never shown again.";
export const MAIN_LINE = 'The portal, Hub, people and sign-in pages. Its records are set on the server.';
export const FLASH_MS = 2000;
export const LINK_DOWN = "The domains service isn't answering: this link can't be opened now.";

const WRAP = '[overflow-wrap:anywhere]';

function Note({
  tone,
  children,
  onDismiss,
  hook,
}: {
  tone: 'info' | 'warn';
  children: React.ReactNode;
  onDismiss?: () => void;
  hook?: Record<`data-${string}`, string>;
}) {
  const Icon = tone === 'warn' ? AlertTriangle : Info;
  return (
    <div
      {...hook}
      role="status"
      className={cn(
        'flex items-start gap-2 rounded border px-3 py-2 text-sm',
        tone === 'warn' ? 'border-warn/40 bg-warn/10' : 'border-border bg-surface-2'
      )}
    >
      <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', tone === 'warn' && 'text-warn-text')} aria-hidden="true" />
      <span className={cn('min-w-0 flex-1', WRAP)}>{children}</span>
      {onDismiss ? (
        <Button type="button" variant="ghost" size="sm" aria-label="Dismiss" onClick={onDismiss} className="-my-1">
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
}

function ErrorLine({ text }: { text: string }) {
  return (
    <p className={cn('mt-1 flex items-start gap-1 text-xs text-danger-text', WRAP)}>
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0">{text}</span>
    </p>
  );
}

function Provider({ id }: { id: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <Globe className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden="true" />
      <Mono className={cn('text-xs', WRAP)}>{id}</Mono>
    </span>
  );
}

function StateBadge({ state }: { state: string }) {
  const s = domainState(state);
  return <Badge variant={s.variant}>{s.word}</Badge>;
}

/** A domain's DNS plan as a sheet (below md). */
function DNSPlanSheet({ name, provider, onClose }: { name: string; provider: string; onClose: () => void }) {
  const wide = useMediaQuery('(min-width: 768px)');
  return (
    <Sheet
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <SheetContent side={wide ? 'right' : 'bottom'} className={sheetClass(wide)}>
        <SheetHeader className="pr-10 text-left">
          <SheetTitle className={WRAP}>DNS plan of {name}</SheetTitle>
          <SheetDescription>Settings → Network</SheetDescription>
        </SheetHeader>
        <div className="min-w-0">
          <DNSPlan target={{ name, provider }} compact />
        </div>
        <div className="mt-auto flex justify-end">
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function DomainsCard({ link }: { link?: DomainsLink | null }) {
  const wide = useMediaQuery('(min-width: 768px)');
  const { domain: main } = useSession();
  const { date } = useHubTime();
  const q = useDomains();
  const [add, setAdd] = React.useState<{ key: number; init?: AddInit } | null>(null);
  const [replace, setReplace] = React.useState<DomainView | null>(null);
  const [remove, setRemove] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState<ReadonlySet<string>>(() => new Set());
  const [mainOpen, setMainOpen] = React.useState(false);
  const [phonePlan, setPhonePlan] = React.useState<{ name: string; provider: string } | null>(null);
  const [flash, setFlash] = React.useState<string | null>(null);
  const [note, setNote] = React.useState('');
  const [warning, setWarning] = React.useState('');
  const [linkDone, setLinkDone] = React.useState(!link);

  const data = q.data;
  const list = data?.list ?? [];
  const down = data?.problem !== undefined;
  const disabled = data?.disabled === true;
  const acts = !!data && !down;

  // The deep link, once, when the list is read (adjusted while rendering).
  // While the service is down (or the read failed) it opens nothing and says so.
  if (!linkDone && link && (data || q.isError)) {
    setLinkDone(true);
    if (q.isError || !data || down) setNote(LINK_DOWN);
    else if ('add' in link) {
      setAdd({ key: -1, init: { name: link.add.name, provider: link.add.provider, fromLink: true } });
    } else {
      const d = data.list.find((x) => x.name === link.token);
      if (!d) setNote(`No added domain ${link.token}.`);
      else {
        setReplace(d);
        setFlash(d.name);
      }
    }
  }

  // A flashed row is marked for FLASH_MS.
  React.useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), FLASH_MS);
    return () => clearTimeout(t);
  }, [flash]);

  const toggle = (name: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(name)) n.delete(name);
      else n.add(name);
      return n;
    });

  const sub = (
    <>
      Extra domains or subdomains for app instances (never for the portal, Hub, people or sign-in pages). Portcullis
      points <code>&lt;domain&gt;</code> and <code>*.&lt;domain&gt;</code> at this server and gets a wildcard
      certificate with the DNS provider&apos;s API token.
    </>
  );

  const addButton = acts ? (
    <Button write type="button" variant="outline" size="sm" onClick={() => setAdd({ key: Date.now() })}>
      <Plus className="h-4 w-4" aria-hidden="true" />
      Add a domain…
    </Button>
  ) : null;

  const rowHooks = (name: string) => ({
    'data-domain-row': name,
    ...(flash === name ? { 'data-flash': '' } : {}),
  });

  let body: React.ReactNode;
  if (q.isError) {
    body = <SectionError what="domains" error={q.error} onRetry={() => void q.refetch()} />;
  } else if (!data) {
    body = <p className="text-sm text-text-muted">Loading the domains…</p>;
  } else if (wide) {
    body = (
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Domain</TableHead>
            <TableHead>DNS provider</TableHead>
            <TableHead>Records</TableHead>
            <TableHead>HTTPS certificate until</TableHead>
            <TableHead>State</TableHead>
            <TableHead>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow data-domain-row={main}>
            <TableCell className="min-w-0 align-top">
              <Mono className={WRAP}>{main}</Mono>{' '}
              <Badge variant="outline" className="align-middle">
                main domain
              </Badge>
              <p className="mt-1 text-xs text-text-muted">{MAIN_LINE}</p>
            </TableCell>
            <TableCell className="align-top text-xs text-text-muted">on the server</TableCell>
            <TableCell className="align-top text-text-muted">—</TableCell>
            <TableCell className="align-top text-text-muted">—</TableCell>
            <TableCell className="align-top text-text-muted">—</TableCell>
            <TableCell className="whitespace-nowrap text-right align-top">
              {disabled ? null : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-domain-dns-main=""
                  aria-haspopup="dialog"
                  aria-label={`DNS of ${main}`}
                  onClick={() => setMainOpen(true)}
                >
                  DNS
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                </Button>
              )}
            </TableCell>
          </TableRow>
          {list.map((d) => {
            const isOpen = acts && open.has(d.name);
            return (
              <React.Fragment key={d.name}>
                <TableRow {...rowHooks(d.name)} className="data-[flash]:bg-accent/15 data-[flash]:outline data-[flash]:outline-2 data-[flash]:outline-accent">
                  <TableCell className="min-w-0 max-w-[28rem] align-top">
                    <Mono className={WRAP}>{d.name}</Mono>
                    {d.last_error ? <ErrorLine text={d.last_error} /> : null}
                  </TableCell>
                  <TableCell className="align-top">
                    <Provider id={d.provider} />
                  </TableCell>
                  <TableCell className="align-top">
                    {d.records_ok ? <Badge variant="success">ok</Badge> : <Badge variant="danger">not ok</Badge>}
                  </TableCell>
                  <TableCell className="whitespace-nowrap align-top">{d.cert_not_after ? date(d.cert_not_after) : '—'}</TableCell>
                  <TableCell className="align-top">
                    <StateBadge state={d.state} />
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right align-top">
                    {acts ? (
                      <span className="inline-flex items-center gap-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          data-domain-dns={d.name}
                          aria-expanded={isOpen}
                          aria-label={`DNS of ${d.name}`}
                          onClick={() => toggle(d.name)}
                        >
                          DNS
                          {isOpen ? (
                            <ChevronUp className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="h-4 w-4" aria-hidden="true" />
                          )}
                        </Button>
                        <DomainMenu name={d.name} onReplace={() => setReplace(d)} onRemove={() => setRemove(d.name)} />
                      </span>
                    ) : null}
                  </TableCell>
                </TableRow>
                {isOpen ? (
                  <TableRow data-dns-row={d.name} className="hover:bg-transparent">
                    <TableCell colSpan={6} className="min-w-0">
                      <DNSPlan target={{ name: d.name, provider: d.provider }} />
                    </TableCell>
                  </TableRow>
                ) : null}
              </React.Fragment>
            );
          })}
        </TableBody>
      </Table>
    );
  } else {
    body = (
      <ul className="space-y-3">
        <li data-domain-card={main} className="space-y-2 rounded-lg border border-border bg-surface p-3">
          <p className="flex flex-wrap items-center gap-2">
            <Mono className={WRAP}>{main}</Mono>
            <Badge variant="outline">main</Badge>
          </p>
          <p className="text-sm text-text-muted">Records set on the server</p>
          {disabled ? null : (
            <Button type="button" variant="outline" data-domain-dns-main="" aria-haspopup="dialog" onClick={() => setMainOpen(true)}>
              DNS…
            </Button>
          )}
        </li>
        {list.map((d) => (
          <li
            key={d.name}
            data-domain-card={d.name}
            {...rowHooks(d.name)}
            className="space-y-2 rounded-lg border border-border bg-surface p-3 data-[flash]:ring-2 data-[flash]:ring-accent"
          >
            <div className="flex flex-wrap items-center gap-2">
              <Mono className={WRAP}>{d.name}</Mono>
              <StateBadge state={d.state} />
            </div>
            <p className={cn('text-sm text-text-muted', WRAP)}>
              {d.provider} · records {d.records_ok ? 'ok' : 'not ok'} · HTTPS until{' '}
              {d.cert_not_after ? date(d.cert_not_after) : '—'}
            </p>
            {d.last_error ? <ErrorLine text={d.last_error} /> : null}
            {acts ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" aria-haspopup="dialog" onClick={() => setPhonePlan({ name: d.name, provider: d.provider })}>
                  DNS…
                </Button>
                <DomainMenu name={d.name} onReplace={() => setReplace(d)} onRemove={() => setRemove(d.name)} />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <SettingsCard id="domains" title="Domains" sub={sub} actions={addButton}>
      <div className="space-y-3">
        {warning ? (
          <Note tone="warn" hook={{ 'data-domain-warning': '' }} onDismiss={() => setWarning('')}>
            {warning}
          </Note>
        ) : null}
        {note ? (
          <Note tone="info" onDismiss={() => setNote('')}>
            {note}
          </Note>
        ) : null}
        {down ? (
          <p role="alert" className={cn('rounded border border-danger/40 bg-danger/10 px-3 py-2 text-sm', WRAP)}>
            {disabled ? data?.problem : DOWN_TEXT}
          </p>
        ) : null}
        {body}
        {data && !down && list.length === 0 ? <p className="text-sm text-text-muted">No added domains.</p> : null}
        {data ? <p className="text-xs text-text-muted">{DOMAINS_FOOT}</p> : null}
      </div>
      {add ? <AddDomainSheet key={add.key} init={add.init} onClose={() => setAdd(null)} /> : null}
      {replace ? <ReplaceTokenSheet name={replace.name} current={replace.provider} onClose={() => setReplace(null)} /> : null}
      {remove ? <RemoveDomainDialog name={remove} onClose={() => setRemove(null)} onWarning={setWarning} /> : null}
      {phonePlan ? <DNSPlanSheet name={phonePlan.name} provider={phonePlan.provider} onClose={() => setPhonePlan(null)} /> : null}
      <MainDNSSheet open={mainOpen} onOpenChange={setMainOpen} />
    </SettingsCard>
  );
}
