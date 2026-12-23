'use client';

/**
 * <AddressesCard inst>: the Overview's Addresses card
 * (instance-overview.html; the old renderOverview's host editor): the live
 * links, the <HostEditor>, "Move to domain" (the main domain and GET
 * /api/domains) with Fill hostnames, the warning, Save hostnames and the
 * result (#inst-hosts-result).
 *
 * Save checks each hostname as the old UI did (the Hub checks again),
 * then PUTs {hosts}: the Hub applies the change before it answers (200,
 * the instance), and the list is read again. A refusal shows under the
 * editor with the typed values kept. While the value differs from the
 * saved hostnames, leaving asks first. The draft lives in OverviewTab
 * (ruling R12), so the phone/desktop switch keeps it.
 */
import * as React from 'react';
import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check } from 'lucide-react';
import { api, unwrap, type CatalogEntry, type InstanceView } from '@portcullis/api';
import { Button, toast, useSession } from '@portcullis/ui';
import { instName } from '../../../lib/apps/model';
import { useCatalog } from '../../../lib/apps/queries';
import {
  diffHosts,
  domainOptionText,
  fillHostnames,
  hostDomains,
  hostProblem,
  hostRows,
  normHost,
  type HostRow,
} from '../../../lib/instance/hosts';
import { useDomains } from '../../../lib/instance/queries';
import { instanceHref } from '../../../lib/updates/format';
import { hostsOf } from '../../apps/apps-table';
import { HostEditor } from '../host-editor';
import { useLeaveGuard } from '../leave-guard';
import { OverviewCard } from './card';
import { useDraft } from './drafts';

const LINK = 'text-accent underline-offset-2 hover:underline';
const NOTE = 'text-sm text-text-muted';

interface HostsDraft {
  /** The edited hostnames; null = untouched (the saved ones show). */
  value: Record<string, string> | null;
  result: { ok: boolean; lines: string[] } | null;
  /** The domain picked under "Move to domain" ("" = the main one). */
  domain: string;
}

const noDraft = (): HostsDraft => ({ value: null, result: null, domain: '' });

/** The editable form: rows, Move to domain, the warning, the result and Save. */
function HostsForm({ inst, t }: { inst: InstanceView; t: CatalogEntry }) {
  const qc = useQueryClient();
  const session = useSession();
  const { data: catalog } = useCatalog();
  const { data: domainList } = useDomains();
  const domains = hostDomains(session.domain, domainList);
  const saved = inst.hosts || {};
  const rows = hostRows(t, saved, true, inst.id);
  const savedValue = Object.fromEntries(rows.map((r) => [r.router, r.value]));

  const [draft, setDraft] = useDraft<HostsDraft>('hosts:' + inst.id, noDraft);
  const value = draft.value ?? savedValue;
  const dirty = draft.value !== null && diffHosts(draft.value, savedValue);
  useLeaveGuard('hosts:' + inst.id, dirty, instName(inst, catalog));
  const domain = domains.some((d) => d.name === draft.domain) ? draft.domain : domains[0]!.name;
  // A delete or a restore running: nothing to save meanwhile (the notice says why).
  const busy = inst.state === 'deleting' || inst.state === 'restoring';

  const alertId = React.useId();
  const unchangedId = React.useId();

  const save = useMutation({
    mutationFn: async (hosts: Record<string, string>) => {
      const v = await unwrap<InstanceView>(
        await api.PUT('/api/instances/{id}/hosts', { params: { path: { id: inst.id } }, body: { hosts } })
      );
      // The card shows the new hostnames once the list has them.
      await qc.invalidateQueries({ queryKey: ['instances'] });
      return v;
    },
    onSuccess: () => {
      setDraft((d) => ({ ...d, value: null, result: { ok: true, lines: ['Hostnames saved and applied.'] } }));
      toast.success('Hostnames of ' + inst.id + ' saved');
      void qc.invalidateQueries({ queryKey: ['lastop', inst.id] });
    },
    onError: (err) =>
      setDraft((d) => ({
        ...d,
        result: { ok: false, lines: [(err as Error).message || 'The hostnames could not be saved.'] },
      })),
  });

  const edit = (next: Record<string, string>) => setDraft((d) => ({ ...d, value: next, result: null }));

  const fill = () => {
    const current: HostRow[] = rows.map((r) => ({ ...r, value: value[r.router] ?? '' }));
    edit(fillHostnames(current, domain));
  };

  const submit = () => {
    if (!dirty || save.isPending) return;
    const hosts = Object.fromEntries(rows.map((r) => [r.router, normHost(value[r.router])]));
    const problems = rows
      .map((r) => hostProblem(r.router, hosts[r.router]!, domains, normHost(saved[r.router]) === hosts[r.router]))
      .filter(Boolean);
    if (problems.length) {
      setDraft((d) => ({ ...d, result: { ok: false, lines: problems } }));
      return;
    }
    setDraft((d) => ({ ...d, result: null }));
    save.mutate(hosts);
  };

  const refused = draft.result && !draft.result.ok;
  return (
    <>
      <HostEditor
        rows={rows}
        domains={domains}
        value={value}
        onChange={edit}
        existing
        describedBy={refused ? alertId : undefined}
      />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label htmlFor="inst-move-domain" className={NOTE}>
          Move to domain
        </label>
        <select
          id="inst-move-domain"
          className="h-10 min-w-0 rounded border border-border bg-surface px-2 text-sm sm:min-w-[200px]"
          style={{ minHeight: 'var(--pc-touch)' }}
          value={domain}
          onChange={(e) => setDraft((d) => ({ ...d, domain: e.target.value }))}
        >
          {domains.map((d) => (
            <option key={d.name} value={d.name} disabled={!d.assignable}>
              {domainOptionText(d)}
            </option>
          ))}
        </select>
        <Button write type="button" variant="outline" size="sm" data-inst-fill="1" onClick={fill}>
          Fill hostnames
        </Button>
      </div>
      <div className="mt-3 flex gap-2 rounded border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn-text" aria-hidden="true" />
        <span>
          Saving applies at once: Keycloak redirect URIs, policies and share links move to the new hostnames and the
          instance restarts. The old hostnames stop working (no redirects).
        </span>
      </div>
      <div id="inst-hosts-result" className="mt-3 empty:hidden">
        {save.isPending ? (
          <p role="status" className={NOTE}>
            Applying…
          </p>
        ) : draft.result && draft.result.ok ? (
          <p role="status" className="flex items-center gap-1.5 text-sm text-text">
            <Check className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
            {draft.result.lines[0]}
          </p>
        ) : draft.result ? (
          <div id={alertId} role="alert" className="text-sm text-danger-text">
            {draft.result.lines.map((l) => (
              <p key={l} className="break-words">
                {l}
              </p>
            ))}
          </div>
        ) : null}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          write
          type="button"
          size="sm"
          data-inst-save-hosts="1"
          disabled={!dirty || save.isPending || busy}
          aria-describedby={dirty ? undefined : unchangedId}
          onClick={submit}
        >
          Save hostnames
        </Button>
        {!dirty && (
          <span id={unchangedId} className={NOTE}>
            No changes.
          </span>
        )}
      </div>
    </>
  );
}

/** The saved hostnames, read-only (a legacy template's). */
function readOnlyRows(hosts: Record<string, string>): HostRow[] {
  return Object.keys(hosts)
    .sort()
    .map((router) => ({ router, subdomain: '', value: hosts[router]!, immutable: true, fixed: true }));
}

export function AddressesCard({ inst }: { inst: InstanceView }) {
  const { data: catalog } = useCatalog();
  const t = catalog?.[inst.template];
  const links = hostsOf(inst);
  const routers = Object.keys((t && t.host_routers) || {});

  let body: React.ReactNode;
  if (!t) {
    body = <p className={NOTE}>Loading…</p>;
  } else if (t.host_form === 'legacy') {
    const rows = readOnlyRows(inst.hosts || {});
    body = (
      <>
        <p className={NOTE + ' mb-3'}>This template still uses ${'{PORTCULLIS_DOMAIN}'} rules: its hostnames are fixed.</p>
        <HostEditor rows={rows} domains={[]} value={inst.hosts || {}} onChange={() => {}} existing />
      </>
    );
  } else if (!routers.length) {
    body = t.mail_provider ? (
      <p className={NOTE} data-managed-by-portcullis="">
        Managed by Portcullis: mail is managed in Settings → Mail and on the{' '}
        <Link href={instanceHref(inst.id, 'mail')} className={LINK}>
          Mail tab
        </Link>
        . A full administrator can open the mail server&apos;s own admin screen read-only from there.
      </p>
    ) : (
      <p className={NOTE}>No web page: this app serves no hostnames (people use it with its own client).</p>
    );
  } else {
    body = <HostsForm inst={inst} t={t} />;
  }

  return (
    <OverviewCard title="Addresses" data-overview-card="addresses">
      {links.length > 0 && !(t && t.mail_provider) && (
        <p className="mb-3 flex flex-wrap items-center gap-x-1 text-sm">
          {links.map((h, n) => (
            <React.Fragment key={h}>
              {n > 0 && <span aria-hidden="true">·</span>}
              {/* A touch target each: wrapped on the phone, two links never sit a line apart. */}
              <a
                className={LINK + ' inline-flex min-w-0 items-center break-all'}
                style={{ minHeight: 'var(--pc-touch)' }}
                href={'https://' + h}
                target="_blank"
                rel="noopener"
              >
                {h} ↗
              </a>
            </React.Fragment>
          ))}
        </p>
      )}
      {body}
    </OverviewCard>
  );
}
