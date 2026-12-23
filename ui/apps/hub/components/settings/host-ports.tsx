'use client';

/**
 * <HostPorts draft dispatch errors>: the instance's host ports, the old
 * settings.js portsHtml and its port-reset action, inside data-ports.
 * Per port definition (data-port-row="<KEY>"):
 *
 * - "<label> <PROTO> [host net] [LAN only] → :<container>" (a range:
 *   "range"), the description, and for LAN-only ports the old tooltip's
 *   reason on the page;
 * - a range: one text input "low-high"; host networking: the host port
 *   only; else the bind address (data-port="<KEY>_BIND"), the host port
 *   (data-port="<KEY>") and Reset (data-action="port-reset"), with "Leave
 *   the host port empty to disable this binding." when not required and
 *   the LAN-only warning (the old words in full, ruling R30) while a
 *   LAN-only port with a host port binds every interface;
 * - the refusal at its row (data-port-err; fields ports.<KEY> and
 *   ports.<KEY>_BIND, lib/settings/errors portKey).
 *
 * A field shows the draft's value, else the definition's (as the old):
 * the draft's ports are what's sent (body(d)).
 */
import * as React from 'react';
import type { PortDefinition } from '@portcullis/api';
import { Badge, Button, READ_ONLY_REASON, useCanWrite } from '@portcullis/ui';
import { type Draft, resetPort, setPort } from '../../lib/settings/draft';
import { portKey } from '../../lib/settings/errors';
import { useEditorOff } from './editors/option-field';

export interface HostPortsProps {
  draft: Draft;
  /** Applies a change to the newest draft. */
  dispatch: (fn: (d: Draft) => Draft) => void;
  /** The refusals shown at the rows, by portKey(KEY). */
  errors?: Record<string, string>;
}

const EVERY_INTERFACE = ['0.0.0.0', '::', '[::]'];
const INPUT = 'rounded border border-border bg-surface px-2 font-mono text-sm';
const HINT = 'text-sm text-text-muted';

function PortRow({ p, draft, dispatch, error }: { p: PortDefinition; draft: Draft; dispatch: HostPortsProps['dispatch']; error?: string }) {
  const off = useEditorOff();
  const proto = String(p.protocol || 'tcp').toLowerCase();
  const label = p.label || p.key;
  const bindKey = p.key + '_BIND';
  const host = p.key in draft.ports ? draft.ports[p.key]! : p.range ? String(p.range) : String(p.default || '');
  // The field shows what the admin typed (an emptied field stays empty);
  // an empty bind is the definition's, as the Hub reads it.
  const bindText = bindKey in draft.ports ? draft.ports[bindKey]! : p.bind || '0.0.0.0';
  const bind = bindText || p.bind || '0.0.0.0';
  const set = (k: string, v: string) => dispatch((d) => setPort(d, k, v));
  const hostInput = (
    <input
      type="number"
      min={1}
      max={65535}
      data-port={p.key}
      value={host}
      placeholder={p.required ? 'required' : 'disabled'}
      aria-label={label + ' host port'}
      disabled={off}
      onChange={(e) => set(p.key, e.target.value)}
      className={INPUT + ' w-28'}
      style={{ minHeight: 'var(--pc-touch)' }}
    />
  );

  return (
    <div data-port-row={p.key} className="flex min-w-0 flex-col gap-1 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <div data-port-meta="" className="flex flex-wrap items-center gap-2">
          <b>{label}</b>
          <Badge>{proto.toUpperCase()}</Badge>
          {p.network_mode_host && <Badge>host net</Badge>}
          {p.lan_only && <Badge>LAN only</Badge>}
          {p.range ? <Badge>range</Badge> : <span className="font-mono text-sm text-text-muted">→ :{p.container}</span>}
        </div>
        {!p.range && !p.network_mode_host && (
          <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
            <input
              type="text"
              data-port={bindKey}
              value={bindText}
              placeholder="0.0.0.0"
              aria-label={label + ' bind address'}
              disabled={off}
              onChange={(e) => set(bindKey, e.target.value)}
              className={INPUT + ' w-40'}
              style={{ minHeight: 'var(--pc-touch)' }}
            />
            {hostInput}
            <Button
              write
              type="button"
              variant="outline"
              size="sm"
              data-action="port-reset"
              data-key={p.key}
              aria-label={'Reset ' + label}
              onClick={() => dispatch((d) => resetPort(d, p.key))}
              style={{ minHeight: 'var(--pc-touch)' }}
            >
              Reset
            </Button>
          </div>
        )}
      </div>
      {p.description && <small className={HINT}>{p.description}</small>}
      {p.lan_only && <small className={HINT}>Should be reachable only from your local networks or VPN.</small>}
      {p.range ? (
        <>
          <input
            type="text"
            data-port={p.key}
            value={host}
            placeholder={p.range}
            aria-label={label}
            disabled={off}
            onChange={(e) => set(p.key, e.target.value)}
            className={INPUT + ' w-40'}
            style={{ minHeight: 'var(--pc-touch)' }}
          />
          <small className={HINT}>low-high; the app binds these host ports itself.</small>
        </>
      ) : p.network_mode_host ? (
        <>
          {hostInput}
          <small className={HINT}>Host network: the app binds this host port itself.</small>
        </>
      ) : (
        <>
          {!p.required && <small className={HINT}>Leave the host port empty to disable this binding.</small>}
          {p.lan_only && host !== '' && EVERY_INTERFACE.includes(bind) && (
            <div data-port-lan-warn="" className="rounded border border-warn px-3 py-2 text-sm text-warn-text">
              {label} will listen on every interface of this server: bind it to a LAN address, or make sure your firewall or router blocks
              port {host} from the internet (Docker-published ports bypass ufw).
            </div>
          )}
        </>
      )}
      {error && (
        <div data-port-err="" role="alert" className="text-sm text-danger-text">
          {error}
        </div>
      )}
    </div>
  );
}

export function HostPorts({ draft, dispatch, errors }: HostPortsProps) {
  const canWrite = useCanWrite();
  const defs = draft.panel.port_definitions || [];
  if (!defs.length) return null;
  return (
    <section data-ports="" className="flex min-w-0 flex-col divide-y divide-border">
      <h2 className="pb-2 text-base font-semibold">Host ports</h2>
      {defs.map((p) => (
        <PortRow key={p.key} p={p} draft={draft} dispatch={dispatch} error={(errors || {})[portKey(p.key)]} />
      ))}
      {!canWrite && <div className="pt-2 text-xs text-text-muted">{READ_ONLY_REASON}</div>}
    </section>
  );
}
