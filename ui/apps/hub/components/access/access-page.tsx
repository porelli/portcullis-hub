'use client';

/**
 * <AccessPage>: /access/ (the old #access tab, web/access.js render();
 * Access mockups (a)–(d)). Hub listener, administrators only, no polling:
 * each list is read on open, after each write and on Try again.
 *
 * - The URL: ?section= (ssh | vpn | signins, SSH access when unknown),
 *   ?sub= (an SSH sub-section, Hosts when unknown), and ?user=, ?kind=,
 *   ?name=, ?root=, ?host_groups= for the sub-sections. The old
 *   #access/… hashes land here through @portcullis/routes' legacy table.
 * - The header: "Access", the status line (sshHeaderStatus,
 *   vpnHeaderStatus, or the history's own line) and the primary action of
 *   the SSH sub-section (SSH_ACTION_LABELS, a <Button write>), none on
 *   Access preview, VPN and history, nor while SSH is off.
 * - The section tabs (role="tablist", data-access-section, aria-selected),
 *   then <div data-access-body="<section>">. A tab or pill replaces the URL
 *   (history.replaceState, never a push) with /access/?section=<id>
 *   [&sub=<id>] and drops the other parameters.
 * - The bodies and the header actions come from ACCESS_SLOTS (slots.tsx),
 *   which Tasks 7–10 fill; `slots` overrides it in tests.
 */
import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import { History, Plus, Terminal, Wifi } from 'lucide-react';
import { Button, cn } from '@portcullis/ui';
import {
  SECTIONS,
  sectionOf,
  sshHeaderStatus,
  subOf,
  vpnHeaderStatus,
  type Section,
  type SSHSub,
} from '../../lib/access/model';
import { useSSHHosts, useSSHSettings, useVPNDevices } from '../../lib/access/queries';
import { SSHSection } from './ssh-section';
import {
  ACCESS_SLOTS,
  EMPTY_PARAMS,
  PARAM_KEYS,
  SSH_ACTION_LABELS,
  type AccessGo,
  type AccessParams,
  type AccessSlots,
  type AccessTarget,
} from './slots';

export const SIGNINS_STATUS = 'One person’s sign-ins, failed sign-ins, apps opened, certificates and help';

const ICONS: Record<Section, React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>> = {
  ssh: Terminal,
  vpn: Wifi,
  signins: History,
};

interface Loc {
  section: Section;
  sub: SSHSub;
  params: AccessParams;
}

function parseLoc(sp: URLSearchParams): Loc {
  const params = { ...EMPTY_PARAMS };
  for (const k of PARAM_KEYS) params[k] = sp.get(k) || '';
  return { section: sectionOf(sp.get('section')), sub: subOf(sp.get('sub')), params };
}

/** /access/?section=<s>[&sub=<sub>][&user=…&kind=…&name=…&root=…&host_groups=…]. */
export function accessURL(to: AccessTarget): string {
  const u = new URLSearchParams();
  const section = to.section ?? 'ssh';
  u.set('section', section);
  if (section === 'ssh' && to.sub) u.set('sub', to.sub);
  for (const k of PARAM_KEYS) {
    const v = to.params?.[k];
    if (v) u.set(k, v);
  }
  return '/access/?' + u.toString();
}

export interface AccessPageProps {
  slots?: AccessSlots;
}

export function AccessPage({ slots = ACCESS_SLOTS }: AccessPageProps) {
  const sp = useSearchParams();
  const search = sp.toString();
  const [loc, setLoc] = React.useState<Loc>(() => parseLoc(sp));
  // A link to /access/?… while the page is open (next/link keeps it mounted):
  // the URL wins (React's derived-state pattern).
  const [seen, setSeen] = React.useState(search);
  if (search !== seen) {
    setSeen(search);
    setLoc(parseLoc(sp));
  }
  const [openAction, setOpenAction] = React.useState<SSHSub | null>(null);
  const idBase = React.useId();

  const go: AccessGo = React.useCallback((to) => {
    const url = accessURL(to);
    window.history.replaceState(null, '', url);
    setLoc(parseLoc(new URL(url, window.location.origin).searchParams));
    setOpenAction(null);
  }, []);

  const { section, sub, params } = loc;
  const settingsQ = useSSHSettings();
  const settings = settingsQ.data;
  const sshOn = settings?.enabled === true;
  const hostsQ = useSSHHosts({ enabled: sshOn });
  const devicesQ = useVPNDevices({ enabled: section === 'vpn' });

  let status = '';
  if (section === 'ssh') {
    if (settings) status = !sshOn ? sshHeaderStatus(settings, []) : hostsQ.data ? sshHeaderStatus(settings, hostsQ.data) : 'SSH access is on';
  } else if (section === 'vpn') {
    status = devicesQ.data ? vpnHeaderStatus(devicesQ.data) : '';
  } else {
    status = SIGNINS_STATUS;
  }

  const actionLabel = section === 'ssh' && sshOn ? SSH_ACTION_LABELS[sub] : undefined;
  const Action = actionLabel ? slots.actions[sub] : undefined;
  const tabId = (k: Section) => `${idBase}-tab-${k}`;
  const SectionBody = section === 'ssh' ? undefined : slots.sections[section];

  return (
    <section className="min-w-0 space-y-4 p-4 md:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="text-xl font-semibold">Access</h1>
          <p data-access-status="" className="min-h-5 text-sm text-text-muted">
            {status}
          </p>
        </div>
        <div data-access-actions="" className="flex flex-wrap items-center gap-2">
          {actionLabel ? (
            <Button write type="button" onClick={() => setOpenAction(sub)}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {actionLabel}
            </Button>
          ) : null}
        </div>
      </header>
      {Action ? (
        <Action
          open={openAction === sub}
          onOpenChange={(o) => setOpenAction(o ? sub : null)}
          params={params}
          go={go}
        />
      ) : null}
      <div role="tablist" aria-label="Access sections" className="flex flex-wrap gap-1 border-b border-border">
        {SECTIONS.map(([k, label]) => {
          const Icon = ICONS[k];
          return (
            <button
              key={k}
              id={tabId(k)}
              type="button"
              role="tab"
              data-access-section={k}
              aria-selected={k === section}
              aria-controls={k === section ? `${idBase}-body` : undefined}
              onClick={() => go({ section: k })}
              className={cn(
                '-mb-px inline-flex min-h-[var(--pc-touch)] items-center gap-2 border-b-2 px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
                k === section ? 'border-accent text-text' : 'border-transparent text-text-muted hover:text-text'
              )}
            >
              <Icon className="h-4 w-4" aria-hidden={true} />
              {label}
            </button>
          );
        })}
      </div>
      <div
        id={`${idBase}-body`}
        role="tabpanel"
        aria-labelledby={tabId(section)}
        data-access-body={section}
        className="min-w-0"
      >
        {section === 'ssh' ? (
          <SSHSection
            sub={sub}
            onSub={(s) => go({ section: 'ssh', sub: s })}
            params={params}
            go={go}
            bodies={slots.ssh}
          />
        ) : SectionBody ? (
          <SectionBody params={params} go={go} />
        ) : (
          <p data-access-placeholder="" className="text-sm text-text-muted">
            {SECTIONS.find(([k]) => k === section)![1]}: coming soon.
          </p>
        )}
      </div>
    </section>
  );
}
