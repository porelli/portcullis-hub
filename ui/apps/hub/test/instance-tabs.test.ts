import { describe, it, expect } from 'vitest';
import type { CatalogEntry, InstanceView, RuntimeInfo } from '@portcullis/api';
import { TAB_LABELS, instanceTabs, resolveTab, templateHasPersonSecret, type TabKey } from '../lib/instance/tabs';
import { appsCatalog, fixtureInstance } from './fixtures/apps';

const labels = (tabs: TabKey[]) => tabs.map((k) => TAB_LABELS[k]).join(' ');

/** A fixture catalog entry by id (throws for an unknown id). */
function cat(id: string): CatalogEntry {
  const t = appsCatalog[id];
  if (!t) throw new Error('no fixture template ' + id);
  return t;
}

const samba = fixtureInstance('samba');
const sambaT: CatalogEntry = {
  ...cat('samba'),
  manifest: {
    ...cat('samba').manifest,
    settings: {
      options: [
        { key: 'WORKGROUP', label: 'Workgroup', type: 'string' },
        { key: 'SMB_PASSWORD', label: 'SMB password', type: 'person_secret' },
      ],
    },
  },
};
const family: InstanceView = {
  ...fixtureInstance('nextcloud-family'),
  databases: [{ service: 'db' } as unknown as NonNullable<InstanceView['databases']>[number]],
};
const nextcloudT: CatalogEntry = {
  ...cat('nextcloud'),
  manifest: { ...cat('nextcloud').manifest, ai: { unsupported: 'No MCP server yet.' } },
};
const stalwart = fixtureInstance('stalwart');
const docker = { runtime: 'docker' } as RuntimeInfo;
const kube = { runtime: 'kubernetes' } as RuntimeInfo;

describe('instanceTabs', () => {
  it('tabs for samba, nextcloud, a kube app and a mail provider', () => {
    expect(labels(instanceTabs(samba, sambaT, docker))).toBe(
      'Overview Updates Backups Access Settings Logs Groups File sharing Usage Expert'
    );
    expect(labels(instanceTabs(family, nextcloudT, docker))).toBe(
      'Overview Updates Backups Database Access Settings Logs Groups Usage AI Expert'
    );
    expect(labels(instanceTabs(stalwart, cat('stalwart'), docker))).toBe(
      'Overview Updates Backups Access Settings Logs Groups Usage Mail Expert'
    );
    // Availability only on Kubernetes.
    expect(labels(instanceTabs(family, nextcloudT, kube))).toBe(
      'Overview Updates Backups Database Access Settings Logs Groups Usage AI Availability Expert'
    );
    expect(instanceTabs(samba, sambaT, undefined)).not.toContain('availability');
  });

  it('a VPN template shows VPN; an unknown template shows the always tabs', () => {
    const vpnT: CatalogEntry = {
      ...cat('gitea'),
      manifest: { ...cat('gitea').manifest, vpn: { label: 'WireGuard' } as NonNullable<CatalogEntry['manifest']['vpn']> },
    };
    expect(instanceTabs(fixtureInstance('gitea'), vpnT, docker)).toContain('vpn');
    expect(labels(instanceTabs(fixtureInstance('ghost'), undefined, undefined))).toBe(
      'Overview Updates Backups Access Settings Logs Groups Usage Expert'
    );
  });

  it('templateHasPersonSecret reads the settings options', () => {
    expect(templateHasPersonSecret(sambaT)).toBe(true);
    expect(templateHasPersonSecret(cat('samba'))).toBe(false);
    expect(templateHasPersonSecret(undefined)).toBe(false);
  });
});

describe('resolveTab', () => {
  const tabs = instanceTabs(samba, sambaT, docker);

  it('delete opens the dialog over overview', () => {
    expect(resolveTab('delete', tabs)).toEqual({ tab: 'overview', openDelete: true });
  });

  it('unknown tab note', () => {
    expect(resolveTab('mail', tabs)).toEqual({ tab: 'overview', note: 'No tab mail for this app: showing Overview' });
    expect(resolveTab('bogus', tabs)).toEqual({ tab: 'overview', note: 'No tab bogus for this app: showing Overview' });
    expect(resolveTab(null, tabs)).toEqual({ tab: 'overview' });
    expect(resolveTab('', tabs)).toEqual({ tab: 'overview' });
    expect(resolveTab('filesharing', tabs)).toEqual({ tab: 'filesharing' });
  });
});
