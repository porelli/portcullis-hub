/**
 * The LAN-only check before an Enable (the old confirmLanOnly's filter,
 * web/index.html:3747–3759): each lan_only port that would listen on
 * every interface (bind 0.0.0.0 / ::, or host networking). It warns and
 * never blocks: an unreadable panel gives [].
 */
import type { SettingsPanel } from '@portcullis/api';

export interface OpenPort {
  label: string;
  port: string;
}

const EVERY_INTERFACE = ['0.0.0.0', '::', '[::]', ''];

export function lanOnlyOpenPorts(panel: SettingsPanel | null | undefined): OpenPort[] {
  if (!panel || typeof panel !== 'object') return [];
  // The old values exactly: only a set "" means disabled; any other falsy
  // value (null, 0) still listens and shows the default port.
  const ports: Record<string, unknown> = panel.ports || {};
  const open: OpenPort[] = [];
  for (const p of panel.port_definitions || []) {
    if (!p || !p.lan_only) continue;
    const host: unknown = p.key in ports ? ports[p.key] : String(p.range || p.default || '');
    if (host === '' && !p.required) continue; // disabled
    const bind = ports[p.key + '_BIND'] || p.bind || '0.0.0.0';
    if (!p.network_mode_host && !EVERY_INTERFACE.includes(bind as string)) continue;
    open.push({ label: p.label || p.key, port: host ? String(host) : String(p.default || '') });
  }
  return open;
}
