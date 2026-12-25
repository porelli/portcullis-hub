'use client';

/**
 * <VpnSettingsCard settings? children?>: the server-wide VPN settings form
 * (the old loadVPNSettings / saveVPNSettings form; settings-network.html's
 * VPN card), mounted by Plan 7b's <NetworkVpnCard> (Settings → Network)
 * with the facts above it and the providers as its children.
 *
 * It takes GET /api/vpn's settings from `settings` (when the caller already
 * read getVpn) or reads them itself. The fields: the users group (with the
 * `group` suffix), devices per person and the device expiry as a segmented
 * radiogroup (#vpn-expiry). `children` render after the fields, then 7.0's
 * <CardFooter> (useCardDraft: "No changes" / "1 change", Discard, Save with
 * data-vpn-settings-save), then the result line (data-vpn-settings-result).
 *
 * Save PUTs /api/vpn/settings with all three fields ({users_group,
 * devices_per_person, expiry}); the Hub answers the stored settings. A
 * refusal is inline at its field (the Hub names it in its words:
 * "devices_per_person: …", "expiry: …", "unknown group …"); anything else
 * goes in the result. Every save ends by invalidating ['vpn'] and the
 * Settings counts.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, unwrap, type VPNView } from '@portcullis/api';
import { Skeleton, cn, toast } from '@portcullis/ui';
import { CardFooter } from '../hub-settings/card-footer';
import { useCardDraft } from '../../lib/hub-settings/draft';
import { invalidateSettingsCounts } from '../../lib/hub-settings/attention';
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
const DEFAULT_SETTINGS: Settings = { users_group: '', devices_per_person: 10, expiry: '90d' };
const draftOf = (s: Settings | null | undefined): Draft => {
  const v = s ?? DEFAULT_SETTINGS;
  return {
    users_group: v.users_group || '',
    dpp: String(v.devices_per_person || 10),
    expiry: v.expiry || '90d',
  };
};

const SEG =
  'inline-flex cursor-pointer items-center px-3 text-sm text-text peer-checked:bg-accent peer-checked:text-accent-fg peer-focus-visible:ring-2 peer-focus-visible:ring-inset peer-focus-visible:ring-focus';

function SettingsForm({ saved, children }: { saved: Settings | null | undefined; children?: React.ReactNode }) {
  const qc = useQueryClient();
  const d = useCardDraft(draftOf(saved), { guardKey: 'settings-vpn', guardName: 'VPN' });
  const [saving, setSaving] = React.useState(false);
  const [fieldErr, setFieldErr] = React.useState<{ field: Field; text: string } | null>(null);
  const [result, setResult] = React.useState<{ ok: boolean; text: string } | null>(null);
  const form = d.draft;
  const ids = { users_group: React.useId(), devices_per_person: React.useId(), expiry: React.useId() };
  const expiryLabel = React.useId();
  const radioName = React.useId();

  const write = async (body: Settings) => {
    setSaving(true);
    try {
      const out = await unwrap<Settings>(await api.PUT('/api/vpn/settings', { body }));
      qc.setQueryData<VPNView>(['vpn'], (v) => (v && out ? { ...v, settings: out } : v));
      d.saved(draftOf(out ?? body));
      setResult({ ok: true, text: 'Saved.' });
      toast.success('VPN settings saved');
    } catch (err) {
      const text = (err as Error).message || 'The VPN settings could not be saved.';
      const field = vpnSettingsField(text);
      if (field) setFieldErr({ field, text });
      else setResult({ ok: false, text });
    } finally {
      setSaving(false);
      await Promise.all([qc.invalidateQueries({ queryKey: ['vpn'] }), invalidateSettingsCounts(qc)]);
    }
  };

  const edit = (next: Partial<Draft>) => {
    d.set(next);
    setFieldErr(null);
    setResult(null);
  };

  const submit = () => {
    if (saving) return;
    setFieldErr(null);
    setResult(null);
    const dpp = form.dpp.trim();
    const n = DPP_RE.test(dpp) ? parseInt(dpp, 10) : NaN;
    if (!(n >= 1 && n <= DPP_MAX)) {
      setFieldErr({ field: 'devices_per_person', text: 'devices_per_person: 1–' + DPP_MAX });
      return;
    }
    void write({ users_group: form.users_group.trim(), devices_per_person: n, expiry: form.expiry });
  };

  const discard = () => {
    d.discard();
    setFieldErr(null);
    setResult(null);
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
    <div data-vpn-settings="" className="min-w-0 space-y-3">
      <div className="min-w-0 max-w-[420px] space-y-3">
        <div className="space-y-1">
          <label htmlFor="vpn-users-group" className="block text-sm font-medium">
            VPN users group
          </label>
          <div className="flex min-w-0 items-stretch">
            <input
              id="vpn-users-group"
              type="text"
              data-vpn-users-group=""
              autoComplete="off"
              spellCheck={false}
              className={INPUT + ' rounded-r-none'}
              style={TOUCH}
              value={form.users_group}
              {...fieldProps('users_group')}
              onChange={(e) => edit({ users_group: e.target.value })}
            />
            <span
              aria-hidden="true"
              className="inline-flex items-center rounded-r border border-l-0 border-border bg-surface-2 px-2 text-sm text-text-muted"
            >
              group
            </span>
          </div>
          <p className="text-xs text-text-muted">Empty: every person.</p>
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
          <span id={expiryLabel} className="block text-sm font-medium">
            Device expiry
          </span>
          <div
            id="vpn-expiry"
            role="radiogroup"
            data-vpn-expiry=""
            aria-labelledby={expiryLabel}
            {...fieldProps('expiry')}
            className="inline-flex max-w-full flex-wrap overflow-hidden rounded border border-border"
          >
            {expiries.map((e, i) => (
              <label key={e.value} className={cn('relative flex', i > 0 && 'border-l border-border')}>
                <input
                  type="radio"
                  name={radioName}
                  value={e.value}
                  checked={form.expiry === e.value}
                  onChange={() => edit({ expiry: e.value })}
                  className="peer sr-only"
                />
                <span className={SEG} style={TOUCH}>
                  {e.label}
                </span>
              </label>
            ))}
          </div>
          {alertAt('expiry')}
        </div>
      </div>
      {children}
      <CardFooter
        changes={d.changes}
        onSave={submit}
        onDiscard={discard}
        saving={saving}
        stale={d.stale}
        saveProps={{ 'data-vpn-settings-save': '' }}
      />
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

export interface VpnSettingsCardProps {
  /** GET /api/vpn's settings, when the caller already read it (no read of its own then). */
  settings?: Settings | null;
  /** Rendered after the fields, above the footer (Settings → Network: the providers). */
  children?: React.ReactNode;
}

export function VpnSettingsCard({ settings, children }: VpnSettingsCardProps = {}) {
  const own = settings === undefined;
  const { data: v, error, isPending } = useVPNView(own);
  if (!own) return <SettingsForm saved={settings}>{children}</SettingsForm>;
  if (isPending) return <Skeleton className="h-48" />;
  if (error || !v) {
    return (
      <p role="alert" className={ALERT}>
        {(error as Error | null)?.message || 'The VPN settings could not be read.'}
      </p>
    );
  }
  return <SettingsForm saved={v.settings}>{children}</SettingsForm>;
}
