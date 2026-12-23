/**
 * The Apps components' test harness: the fake API with the apps.html
 * fixtures, the real providers (confirm, op progress, the launchers, or
 * spies in their place) and a request log.
 */
import * as React from 'react';
import { vi } from 'vitest';
import type { OpRecord, PortDefinition, SettingsPanel } from '@portcullis/api';
import { ConfirmProvider, Toaster, TypedConfirmProvider } from '@portcullis/ui';
import { OpProgressProvider } from '../components/op/op-progress-context';
import {
  DeleteLauncherProvider,
  SetupLauncherProvider,
  type DeleteLauncher,
  type SetupLauncher,
} from '../components/apps/launchers';
import { DeletedResultsProvider } from '../components/delete/deleted-result';
import { appsCatalogList, appsDirectory, jellyfinEnableRecord } from './fixtures/apps';
import { json, makeSession, mockApi, renderWithSession, type Route } from '../../../packages/ui/test/session-fixture';

export function stubWide(wide: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width: 768px') ? wide : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

export interface Sent {
  method: string;
  path: string;
  query: string;
  body: unknown;
}

/** An op record any instance's sheet can read. */
export function recordFor(instance: string, opId: string, op = 'enable'): OpRecord {
  return { ...jellyfinEnableRecord, op, op_id: opId, steps: [{ key: 'check', label: 'Check the settings', state: 'running' }] };
}

/** mockApi with the shared fixtures plus routes; every request is logged. */
export function serveApps(routes: Record<string, Route> = {}, session = makeSession()) {
  const sent: Sent[] = [];
  const all: Record<string, Route> = {
    'GET /api/session': () => json(session),
    'GET /api/templates': () => json(appsCatalogList),
    'GET /api/directory': () => json(appsDirectory),
    'GET /api/instances/jellyfin/op': () => json(jellyfinEnableRecord),
    ...routes,
  };
  const wrapped: Record<string, Route> = {};
  for (const [k, r] of Object.entries(all)) {
    wrapped[k] = async (req) => {
      const u = new URL(req.url);
      const text = req.method === 'GET' ? '' : await req.clone().text();
      sent.push({ method: req.method, path: u.pathname, query: u.search, body: text ? JSON.parse(text) : undefined });
      return r(req);
    };
  }
  mockApi(wrapped);
  return sent;
}

export function renderApps(
  ui: React.ReactElement,
  spies: { setup?: SetupLauncher; del?: DeleteLauncher } = {}
) {
  return renderWithSession(
    <ConfirmProvider>
      <TypedConfirmProvider>
        <OpProgressProvider>
          <SetupLauncherProvider launcher={spies.setup}>
            <DeletedResultsProvider>
              <DeleteLauncherProvider launcher={spies.del}>{ui}</DeleteLauncherProvider>
            </DeletedResultsProvider>
          </SetupLauncherProvider>
        </OpProgressProvider>
      </TypedConfirmProvider>
      <Toaster />
    </ConfirmProvider>
  );
}

/** A lan_only port definition (the settings panel's port_definitions). */
export function portDef(key: string, o: Partial<PortDefinition> = {}): PortDefinition {
  return {
    key,
    label: '',
    description: '',
    container: 0,
    protocol: 'tcp',
    default: 0,
    bind: '',
    required: false,
    service: 'app',
    network_mode_host: false,
    range: '',
    lan_only: true,
    ...o,
  };
}

/** A settings panel with only what the LAN-only check reads. */
export function panelWith(defs: PortDefinition[], ports: Record<string, string> = {}): SettingsPanel {
  return { port_definitions: defs, ports } as unknown as SettingsPanel;
}

/** jsdom has no canvas: axe's colour-contrast rule can't run here. */
export const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };

/** A next/link's href as the export writes it: jsdom drops the trailing slash (trailingSlash is the build's). */
export const linkHref = (el: Element) => (el.getAttribute('href') || '').replace(/^(\/[^?#]*[^/?#])(?=[?#]|$)/, '$1/');
