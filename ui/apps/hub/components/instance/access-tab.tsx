'use client';

/**
 * <AccessTab inst>: who can reach the instance (the old loadReach /
 * saveReach, instance-tabs.html's Access frames): Reachable from, Through
 * (every live VPN provider, or "every VPN provider"), "Public links stay on
 * the internet" in server mode, Save access… and its result; and what skips
 * Portcullis sign-in here (inst.bypass in full, display only).
 *
 * Save asks first ("Make <id> reachable …? … It restarts."), then PUTs
 * exactly the boxes ticked (lib/instance/reach: never wider than chosen).
 * The Hub answers 204 and restarts the app itself (no operation to follow),
 * so the result says so; the instances and the VPN view are read again.
 * While the form differs from the saved reach, leaving asks first.
 */
import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, unwrap, type InstanceView, type ReachView, type VPNView } from '@portcullis/api';
import { Button, Skeleton, confirm, toast } from '@portcullis/ui';
import { instName } from '../../lib/apps/model';
import { useCatalog } from '../../lib/apps/queries';
import { useVPNView } from '../../lib/instance/queries';
import {
  ANY,
  liveIds,
  providerLabel,
  reachBody,
  reachConfirm,
  reachForm,
  sameReach,
  serverMode,
  widensReach,
  type ReachForm,
} from '../../lib/instance/reach';
import { BypassDetails } from '../apps/bypass-button';
import { OverviewCard } from './overview/card';
import { useLeaveGuard } from './leave-guard';

const NOTE = 'text-sm text-text-muted';
const CHECK = 'flex items-center gap-2 text-sm';
const BOX_STYLE = { minWidth: 'var(--pc-touch)', minHeight: 'var(--pc-touch)' } as const;
const BOX = 'rounded border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus';

type Result = { ok: boolean; text: string } | null;

function ReachEditor({ inst, v }: { inst: InstanceView; v: VPNView }) {
  const id = inst.id;
  const qc = useQueryClient();
  const { data: catalog } = useCatalog();
  const saved = reachForm(v, id);
  const [draft, setDraft] = React.useState<ReachForm | null>(null);
  const [result, setResult] = React.useState<Result>(null);
  const form = draft ?? saved;
  const dirty = draft !== null && !sameReach(v, draft, saved);
  useLeaveGuard('reach:' + id, dirty, instName(inst, catalog));

  const ids = liveIds(v);
  const server = serverMode(v);
  const alertId = React.useId();

  const edit = (next: Partial<ReachForm>) => {
    setDraft({ ...form, ...next });
    setResult(null);
  };
  const tick = (pid: string, on: boolean) =>
    edit({ via: on ? [...form.via.filter((x) => x !== pid), pid] : form.via.filter((x) => x !== pid) });

  const save = useMutation({
    mutationFn: async (body: ReachView) => {
      await unwrap<void>(await api.PUT('/api/instances/{id}/reach', { params: { path: { id } }, body }));
      // The form shows the stored reach once the VPN view has it.
      await qc.invalidateQueries({ queryKey: ['vpn'] });
      void qc.invalidateQueries({ queryKey: ['instances'] });
    },
    onSuccess: () => {
      setDraft(null);
      setResult({ ok: true, text: 'Saved: the app restarts with its new access.' });
      toast.success('Access of ' + id + ' saved');
    },
    onError: (err) => setResult({ ok: false, text: (err as Error).message || 'The access could not be saved.' }),
  });

  const submit = async () => {
    if (save.isPending) return;
    const body = reachBody(v, form);
    const words = reachConfirm(v, id, body);
    // Any widening (the internet, a provider or every provider more, public links on) is the red choice.
    const widens = widensReach(saved, body);
    if (!(await confirm({ title: words.title, body: words.body, confirmLabel: 'Save and restart', danger: widens })))
      return;
    setResult(null);
    save.mutate(body);
  };

  const refused = result && !result.ok;
  return (
    <div className="space-y-3" data-reach={id}>
      <div className="max-w-[420px] space-y-1">
        <label htmlFor="reach-mode" className="block text-sm font-medium">
          Reachable from
        </label>
        <select
          id="reach-mode"
          data-reach-mode=""
          className="h-10 w-full min-w-0 rounded border border-border bg-surface px-2 text-sm"
          style={{ minHeight: 'var(--pc-touch)' }}
          value={form.mode}
          aria-describedby={refused ? alertId : undefined}
          onChange={(e) => edit({ mode: e.target.value === 'vpn' ? 'vpn' : 'internet' })}
        >
          <option value="vpn">only Portcullis VPNs</option>
          <option value="internet">the internet (default)</option>
        </select>
      </div>
      <fieldset data-reach-through="" className="min-w-0">
        <legend className="text-sm font-semibold">Through</legend>
        <label className={CHECK}>
          <input
            type="checkbox"
            className={BOX}
            style={BOX_STYLE}
            data-reach-via={ANY}
            checked={form.via.includes(ANY)}
            onChange={(e) => tick(ANY, e.target.checked)}
          />
          every VPN provider
        </label>
        {ids.map((pid) => (
          <label key={pid} className={CHECK}>
            <input
              type="checkbox"
              className={BOX}
              style={BOX_STYLE}
              data-reach-via={pid}
              checked={form.via.includes(pid)}
              onChange={(e) => tick(pid, e.target.checked)}
            />
            <span className="min-w-0 break-words">{providerLabel(v, pid)}</span>
          </label>
        ))}
      </fieldset>
      {server && (
        <label className={CHECK}>
          <input
            type="checkbox"
            className={BOX}
            style={BOX_STYLE}
            data-reach-public-links=""
            checked={form.publicLinks}
            onChange={(e) => edit({ publicLinks: e.target.checked })}
          />
          Public links stay on the internet (server mode)
        </label>
      )}
      {!ids.length && (
        <p className={NOTE}>
          {"No VPN is wired yet: wire a VPN first (Settings → Network → VPN, or a VPN app's VPN tab)."}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          write
          type="button"
          size="sm"
          data-reach-save={id}
          disabled={save.isPending}
          onClick={() => void submit()}
        >
          Save access…
        </Button>
      </div>
      <p className={NOTE}>
        VPN-only apps answer only on the VPN entrypoint, behind sign-in and the device ↔ person binding. Switching back
        to the internet widens access.
      </p>
      <div data-reach-result="">
        {result &&
          (result.ok ? (
            <p role="status" className="text-sm">
              {result.text}
            </p>
          ) : (
            <p id={alertId} role="alert" className="text-sm text-danger-text">
              {result.text}
            </p>
          ))}
      </div>
    </div>
  );
}

function ReachBox({ inst }: { inst: InstanceView }) {
  const { data: v, error, isPending } = useVPNView();
  return (
    <div data-reach-box="">
      {isPending ? (
        <Skeleton className="h-32" />
      ) : error || !v ? (
        <p role="alert" className="text-sm text-danger-text">
          {(error as Error | null)?.message || 'The VPN view could not be read.'}
        </p>
      ) : (
        <ReachEditor inst={inst} v={v} />
      )}
    </div>
  );
}

export function AccessTab({ inst }: { inst: InstanceView }) {
  const bypass = inst.bypass || [];
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <OverviewCard title="Who can reach it" data-reach-section="" className="space-y-0">
        <p className={NOTE + ' -mt-2 mb-3'}>Where requests may come from.</p>
        <ReachBox inst={inst} />
      </OverviewCard>
      <OverviewCard title="What skips Portcullis sign-in here">
        <p className={NOTE + ' -mt-2 mb-3'}>{"From the Hub's own router model; display only."}</p>
        {bypass.length ? (
          <div className="space-y-2">
            {bypass.map((b, i) => (
              <BypassDetails key={i} b={b} inst={inst} scope="access" i={i} shown heading="h3" />
            ))}
          </div>
        ) : (
          <p className="text-sm">Nothing skips Portcullis sign-in here.</p>
        )}
      </OverviewCard>
    </div>
  );
}
