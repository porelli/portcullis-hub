'use client';

/**
 * <VpnSettingsCard>: VPN settings (Plan 3f Task 5), exported for Plan 7's Settings → Network.
 * Shows:
 * - VPN users group
 * - Built-in devices per person
 * - Expiry (30d, 90d, 1y, never)
 * - Save button
 */
import * as React from 'react';
import { useMutation } from '@tanstack/react-query';
import { api, unwrap } from '@portcullis/api';
import { Button, toast } from '@portcullis/ui';

const EXPIRY_OPTIONS = ['30d', '90d', '1y', 'never'] as const;

export function VpnSettingsCard() {
  const [settings, setSettings] = React.useState({ users_group: '', devices_per_person: 10, expiry: '1y' });
  const [result, setResult] = React.useState<{ ok: boolean; text: string } | null>(null);

  const saveMut = useMutation({
    mutationFn: async (body: { users_group: string; devices_per_person: number; expiry: string }) => {
      const result = await unwrap<{ users_group: string; devices_per_person: number; expiry: string }>(
        await api.PUT('/api/vpn/settings', { body })
      );
      return result;
    },
    onSuccess: (data) => {
      setSettings(data);
      setResult({ ok: true, text: 'Saved.' });
      toast.success('VPN settings saved');
    },
    onError: (err) => {
      setResult({ ok: false, text: (err as Error).message || 'The settings could not be saved.' });
    },
  });

  const handleSave = () => {
    setResult(null);
    saveMut.mutate(settings);
  };

  return (
    <div data-vpn-settings="" className="space-y-4 rounded-lg border border-border bg-surface p-4">
      <h2 className="text-lg font-semibold">VPN Settings</h2>

      <div className="space-y-3">
        <div>
          <label htmlFor="vpn-users-group" className="block text-sm font-medium">
            VPN users group
          </label>
          <p className="mb-1 text-xs text-text-muted">Empty: every person</p>
          <input
            id="vpn-users-group"
            data-vpn-users-group=""
            type="text"
            value={settings.users_group}
            onChange={(e) => setSettings({ ...settings, users_group: e.target.value })}
            className="w-full max-w-md rounded border border-border bg-surface px-3 py-2 text-sm"
            style={{ minHeight: 'var(--pc-touch)' }}
          />
        </div>

        <div>
          <label htmlFor="vpn-dpp" className="block text-sm font-medium">
            Built-in devices per person
          </label>
          <input
            id="vpn-dpp"
            data-vpn-dpp=""
            type="number"
            min="1"
            max="100"
            value={settings.devices_per_person}
            onChange={(e) => setSettings({ ...settings, devices_per_person: parseInt(e.target.value, 10) || 1 })}
            className="w-24 rounded border border-border bg-surface px-3 py-2 text-sm"
            style={{ minHeight: 'var(--pc-touch)' }}
          />
        </div>

        <div>
          <label htmlFor="vpn-expiry" className="block text-sm font-medium">
            Device expiry
          </label>
          <select
            id="vpn-expiry"
            data-vpn-expiry=""
            value={settings.expiry}
            onChange={(e) => setSettings({ ...settings, expiry: e.target.value })}
            className="w-32 rounded border border-border bg-surface px-3 py-2 text-sm"
            style={{ minHeight: 'var(--pc-touch)' }}
          >
            {EXPIRY_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        </div>

        <div>
          <Button data-vpn-settings-save="" onClick={handleSave} disabled={saveMut.isPending}>
            Save
          </Button>
        </div>

        {result && (
          <div
            data-vpn-settings-result=""
            role="alert"
            className={result.ok ? 'text-sm text-text-muted' : 'text-sm text-danger-text'}
          >
            {result.text}
          </div>
        )}
      </div>
    </div>
  );
}
