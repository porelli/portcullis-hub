/**
 * The instance page's test harness: the instance-overview.html fixtures
 * behind the fake API (every request logged), and the Hub's providers
 * (confirm, typed confirm, op progress, the launchers or spies, the leave guard, the
 * page flash). Callers mock next/navigation (the leave guard's router).
 */
import * as React from 'react';
import type { ContainerStatus, DoctorReport, InstanceView, OpRecord, RuntimeInfo, ServersPage } from '@portcullis/api';
import { ConfirmProvider, Toaster, TypedConfirmProvider } from '@portcullis/ui';
import { OpProgressProvider } from '../components/op/op-progress-context';
import {
  DeleteLauncherProvider,
  SetupLauncherProvider,
  type DeleteLauncher,
  type SetupLauncher,
} from '../components/apps/launchers';
import { LeaveGuardProvider } from '../components/instance/leave-guard';
import { FolderDialogsProvider } from '../components/hub-settings/storage/folder-dialogs';
import { PageFlashProvider } from '../components/instance/page-flash';
import { DeletedResultsProvider } from '../components/delete/deleted-result';
import {
  FAMILY,
  emptyDoctor,
  familyBackups,
  familyStatus,
  pageCatalogList,
  pageDirectory,
  pageInstances,
  pageServers,
} from './fixtures/instance';
import { json, makeSession, mockApi, renderWithSession, type Route } from '../../../packages/ui/test/session-fixture';
import type { Sent } from './test-render';
import type { QueryClient } from '@tanstack/react-query';

export const dockerRuntime: RuntimeInfo = {
  runtime: 'docker',
  verified: true,
  engine: 'Engine',
  engine_version: '27.0.0',
  mismatch: '',
  rootless: false,
  uid_map: null,
  gid_map: null,
  unprivileged_port_start: null,
  selinux: false,
};

export interface PageServe {
  /** GET /api/instances: a list, or a function for each read (n counts from 0). */
  instances?: InstanceView[] | ((n: number) => InstanceView[]);
  /** GET /api/templates/lastop/<id> per id (default null). */
  lastop?: Record<string, OpRecord | null>;
  doctor?: DoctorReport;
  runtime?: RuntimeInfo;
  /** GET /api/servers (default: the primary and nas-garage). */
  servers?: ServersPage;
  /** GET /api/templates/status/<id> per id (default: familyStatus for nextcloud-family, else none). */
  status?: Record<string, ContainerStatus[]>;
  /** GET /api/instances/<id>/backups per id (default: familyBackups for nextcloud-family, else none). */
  backups?: Record<string, unknown[]>;
  session?: ReturnType<typeof makeSession>;
  routes?: Record<string, Route>;
}

export function servePage(o: PageServe = {}) {
  const sent: Sent[] = [];
  let reads = 0;
  const list = (): InstanceView[] => {
    const n = reads++;
    const i = o.instances ?? pageInstances;
    return typeof i === 'function' ? i(n) : i;
  };
  const all: Record<string, Route> = {
    'GET /api/session': () => json(o.session ?? makeSession()),
    'GET /api/instances': () => json(list()),
    'GET /api/templates': () => json(pageCatalogList),
    'GET /api/instances/ops': () => json({}),
    'GET /api/runtime': () => json(o.runtime ?? dockerRuntime),
    'GET /api/doctor': () => json(o.doctor ?? emptyDoctor),
    'GET /api/directory': () => json(pageDirectory),
    'GET /api/servers': () => json(o.servers ?? pageServers),
  };
  const status: Record<string, ContainerStatus[]> = { [FAMILY]: familyStatus, ...o.status };
  const backups: Record<string, unknown[]> = { [FAMILY]: familyBackups, ...o.backups };
  for (const i of pageInstances) {
    all[`GET /api/templates/lastop/${i.id}`] = () => json(o.lastop?.[i.id] ?? null);
    all[`GET /api/templates/status/${i.id}`] = () => json(status[i.id] ?? []);
    all[`GET /api/instances/${i.id}/backups`] = () => json(backups[i.id] ?? []);
  }
  for (const [id, r] of Object.entries(o.lastop ?? {})) all[`GET /api/templates/lastop/${id}`] = () => json(r);
  Object.assign(all, o.routes ?? {});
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

/** The Hub's providers around ui (hub-shell's order). */
export function PageProviders({
  children,
  spies = {},
}: {
  children: React.ReactNode;
  spies?: { setup?: SetupLauncher; del?: DeleteLauncher };
}) {
  return (
    <ConfirmProvider>
      <TypedConfirmProvider>
        <LeaveGuardProvider>
          <FolderDialogsProvider>
            <PageFlashProvider>
              <OpProgressProvider>
                <DeletedResultsProvider>
                  <SetupLauncherProvider launcher={spies.setup}>
                    <DeleteLauncherProvider launcher={spies.del}>{children}</DeleteLauncherProvider>
                  </SetupLauncherProvider>
                </DeletedResultsProvider>
              </OpProgressProvider>
            </PageFlashProvider>
          </FolderDialogsProvider>
        </LeaveGuardProvider>
      </TypedConfirmProvider>
      <Toaster />
    </ConfirmProvider>
  );
}

export function renderPage(
  ui: React.ReactElement,
  spies: { setup?: SetupLauncher; del?: DeleteLauncher } = {},
  client?: QueryClient
) {
  return renderWithSession(<PageProviders spies={spies}>{ui}</PageProviders>, client);
}
