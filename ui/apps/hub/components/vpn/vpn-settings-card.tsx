'use client';

/**
 * <VpnSettingsCard>: the server-wide VPN settings form (the old
 * loadVPNSettings / saveVPNSettings form; settings-network.html's VPN
 * card), exported for Plan 7's Settings → Network, which mounts it inside
 * its VPN card with the facts and the providers table. Not mounted yet.
 *
 * It reads GET /api/vpn's settings and Save PUTs /api/vpn/settings with
 * all three fields ({users_group, devices_per_person, expiry}); the Hub
 * answers the stored settings. A refusal is inline at its field (the Hub
 * names it in its words: "devices_per_person: …", "expiry: …", "unknown
 * group …"); anything else goes in the result.
 */
import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, unwrap, type VPNView } from '@portcullis/api';
import { Button, Skeleton, toast } from '@portcullis/ui';
import { useVPNView } from '../../lib/instance/queries';

type Settings = VPNView['settings'];
type Field = 'users_group' | 'devices_per_person' | 'expiry';

/** The expiry choices (the old exp list), in the mockup's words. */
export const VPN_EXPIRY: ReadonlyArray<{ value: string; label: string }> = [
  { value: '30d', label: '30 days' },
  { value: '90d', label: '90 days' },
  { value: '1y', label: '1 year' },
  { value: 'never', label: 'never' },
];

const DPP_RE = /^[0-9]{1,3}$/;
const DPP_MAX = 100;

/** The field a Hub refusal names, from its words (SetVPNSettings' messages); null = the form as a whole. */
export function vpnSettingsField(message: string): Field | null {
  if (/^devices_per_person\b/.test(message)) return 'devices_per_person';
  if (/^expiry\b/.test(message)) return 'expiry';
  if (/^unknown group\b/.test(message)) return 'users_group';
  return null;
}

const INPUT =
  'w-full min-w-0 rounded border border-border bg-surface px-3 py-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus';
const TOUCH = { minHeight: 'var(--pc-touch)' } as const;
const ALERT = 'text-sm text-danger-text';

type Draft = { users_group: string; dpp: string; expiry: string };
const draftOf = (s: Settings): Draft => ({
  users_group: s.users_group || '',
  dpp: String(s.devices_per_person || 10),
  expiry: s.expiry || '90d',
});

function SettingsForm({ saved }: { saved: Settings }) {
  const qc = useQueryClient();
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [fieldErr, setFieldErr] = React.useState<{ field: Field; text: string } | null>(null);
  const [result, setResult] = React.useState<{ ok: boolean; text: string } | null>(null);
  const form = draft ?? draftOf(saved);
  const ids = { users_group: React.useId(), devices_per_person: React.useId(), expiry: React.useId() };

  const save = useMutation({
    mutationFn: async (body: Settings) => {
      const out = await unwrap<Settings>(await api.PUT('/api/vpn/settings', { body }));
      qc.setQueryData<VPNView>(['vpn'], (v) => (v && out ? { ...v, settings: out } : v));
      void qc.invalidateQueries({ queryKey: ['vpn'] });
      return out;
    },
    onSuccess: () => {
      setDraft(null);
      setResult({ ok: true, text: 'Saved.' });
      toast.success('VPN settings saved');
    },
    onError: (err) => {
      const text = (err as Error).message || 'The VPN settings could not be saved.';
      const field = vpnSettingsField(text);
      if (field) setFieldErr({ field, text });
      else setResult({ ok: false, text });
    },
  });

  const edit = (next: Partial<Draft>) => {
    setDraft({ ...form, ...next });
    setFieldErr(null);
    setResult(null);
  };

  const submit = () => {
    if (save.isPending) return;
    setFieldErr(null);
    setResult(null);
    const dpp = form.dpp.trim();
    const n = DPP_RE.test(dpp) ? parseInt(dpp, 10) : NaN;
    if (!(n >= 1 && n <= DPP_MAX)) {
      setFieldErr({ field: 'devices_per_person', text: 'devices_per_person: 1–' + DPP_MAX });
      return;
    }
    save.mutate({ users_group: form.users_group.trim(), devices_per_person: n, expiry: form.expiry });
  };

  const errAt = (f: Field) => (fieldErr && fieldErr.field === f ? fieldErr.text : '');
  const fieldProps = (f: Field) => ({
    'aria-invalid': errAt(f) ? true : undefined,
    'aria-describedby': errAt(f) ? ids[f] : undefined,
  });
  const alertAt = (f: Field) =>
    errAt(f) ? (
      <p id={ids[f]} role="alert" className={ALERT} data-vpn-settings-err={f}>
        {errAt(f)}
      </p>
    ) : null;

  // A stored expiry outside the four (a longer duration) stays choosable, so Save never changes it unseen.
  const expiries = VPN_EXPIRY.some((e) => e.value === form.expiry)
    ? VPN_EXPIRY
    : [...VPN_EXPIRY, { value: form.expiry, label: form.expiry }];

  return (
    <div data-vpn-settings="" className="min-w-0 max-w-[420px] space-y-3">
      <div className="space-y-1">
        <label htmlFor="vpn-users-group" className="block text-sm font-medium">
          VPN users group
        </label>
        <p className="text-xs text-text-muted">Empty: every person.</p>
        <input
          id="vpn-users-group"
          type="text"
          data-vpn-users-group=""
          autoComplete="off"
          spellCheck={false}
          className={INPUT}
          style={TOUCH}
          value={form.users_group}
          {...fieldProps('users_group')}
          onChange={(e) => edit({ users_group: e.target.value })}
        />
        {alertAt('users_group')}
      </div>
      <div className="space-y-1">
        <label htmlFor="vpn-dpp" className="block text-sm font-medium">
          Devices per person
        </label>
        <div className="flex items-center gap-2">
          <input
            id="vpn-dpp"
            type="text"
            inputMode="numeric"
            data-vpn-dpp=""
            className={INPUT + ' w-24 font-mono'}
            style={TOUCH}
            value={form.dpp}
            {...fieldProps('devices_per_person')}
            onChange={(e) => edit({ dpp: e.target.value })}
          />
          <span className="text-sm text-text-muted">built-in devices (1–100)</span>
        </div>
        {alertAt('devices_per_person')}
      </div>
      <div className="space-y-1">
        <label htmlFor="vpn-expiry" className="block text-sm font-medium">
          Device expiry
        </label>
        <select
          id="vpn-expiry"
          data-vpn-expiry=""
          className={INPUT}
          style={TOUCH}
          value={form.expiry}
          {...fieldProps('expiry')}
          onChange={(e) => edit({ expiry: e.target.value })}
        >
          {expiries.map((e) => (
            <option key={e.value} value={e.value}>
              {e.label}
            </option>
          ))}
        </select>
        {alertAt('expiry')}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button write type="button" size="sm" data-vpn-settings-save="" disabled={save.isPending} onClick={submit}>
          Save
        </Button>
      </div>
      <div data-vpn-settings-result="">
        {result && (
          <p role={result.ok ? 'status' : 'alert'} className={result.ok ? 'text-sm' : ALERT}>
            {result.text}
          </p>
        )}
      </div>
    </div>
  );
}

export function VpnSettingsCard() {
  const { data: v, error, isPending } = useVPNView(true);
  if (isPending) return <Skeleton className="h-48" />;
  if (error || !v) {
    return (
      <p role="alert" className={ALERT}>
        {(error as Error | null)?.message || 'The VPN settings could not be read.'}
      </p>
    );
  }
  return <SettingsForm saved={v.settings} />;
}
