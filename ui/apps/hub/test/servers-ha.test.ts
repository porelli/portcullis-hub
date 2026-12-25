/**
 * Plan 7f Task 3: the HA model (web/ha.js's ITEM_LABEL, LEVEL, ROBUST, the
 * quorum pills and needsConfirm), with the guarantee from guarantee_code.
 * Unknown levels, robustness and codes are never green (Review Focus 5).
 */
import { describe, it, expect } from 'vitest';
import type { HANode, HAView, ServerView } from '@portcullis/api';
import {
  GUARANTEE,
  ITEM_LABEL,
  LEVEL,
  QUORUM,
  ROBUST,
  guaranteeBadge,
  haStatus,
  itemLabel,
  levelOf,
  needsConfirm,
  quorumBadge,
  robustOf,
} from '../lib/hub-settings/servers/ha';

const view = (over: Partial<HAView> = {}): HAView => ({
  experimental: true,
  enabled: false,
  checklist: [],
  guarantee: 'Degraded: one more failure may lose the last writes',
  guarantee_code: 'degraded',
  nodes: [],
  quorum: {
    etcd: { voters: 3, healthy: 3 },
    vault: { voters: 3, healthy: 2 },
    sentinel: { voters: 3, healthy: 1 },
  },
  sites: [],
  dns: [],
  credentials_note: '',
  command: './portcullis ha enable',
  frontdoor: { state: '', error: '', snapshot_stale: false, snapshot_at: '' },
  volumes: [],
  warnings: [],
  known_gaps: [],
  fresh_auth: null,
  ...over,
});
const hn = (name: string, role: string, over: Partial<HANode> = {}): HANode => ({
  name,
  role,
  class: 'home',
  site: 'main',
  ready: true,
  fencing: true,
  n_minus_1: 'green',
  ...over,
});

describe('ha model', () => {
  it('labels, levels, guarantee and quorum', () => {
    expect(ITEM_LABEL).toEqual({
      nodes: '3 or more nodes',
      servers: '3 or more servers',
      storage: 'Storage nodes',
      ingress: 'Ingress nodes',
      backup_destination: 'Offsite backup destination',
      n_minus_1: 'N−1 check',
      watchdog: 'Watchdogs (fencing)',
      site_gateway: 'A reachable node at every site',
      site_rtt: 'Servers within 100 ms of each other',
    });
    expect(itemLabel('watchdog')).toBe('Watchdogs (fencing)');
    expect(itemLabel('<b>new</b>')).toBe('<b>new</b>');
    expect(itemLabel('toString')).toBe('toString');

    expect(LEVEL).toEqual({
      green: { tone: 'success', word: 'green' },
      yellow: { tone: 'warn', word: 'yellow' },
      red: { tone: 'danger', word: 'red' },
      unknown: { tone: 'danger', word: 'unknown' },
    });
    expect(levelOf('yellow')).toEqual({
      level: 'yellow',
      tone: 'warn',
      word: 'yellow',
    });
    // Anything outside the list is unknown, in red.
    for (const lv of ['<x>', '', undefined, 'constructor', 'GREEN']) {
      expect(levelOf(lv)).toEqual({
        level: 'unknown',
        tone: 'danger',
        word: 'unknown',
      });
    }

    expect(ROBUST).toEqual({
      healthy: 'success',
      degraded: 'warn',
      faulted: 'danger',
    });
    expect(robustOf('healthy')).toEqual({ tone: 'success', word: 'healthy' });
    expect(robustOf('faulted')).toEqual({ tone: 'danger', word: 'faulted' });
    expect(robustOf('weird')).toEqual({ tone: 'warn', word: 'weird' });
    expect(robustOf('')).toEqual({ tone: 'warn', word: 'unknown' });

    expect(GUARANTEE).toEqual({
      zero_loss: { word: 'Zero loss on one failure', tone: 'success' },
      degraded: {
        word: 'One failure may lose the last seconds of writes',
        tone: 'warn',
      },
    });
    expect(guaranteeBadge(view({ guarantee_code: 'zero_loss', guarantee: 'whatever' }))).toEqual({
      word: 'Zero loss on one failure',
      tone: 'success',
    });
    expect(guaranteeBadge(view())).toEqual({
      word: 'One failure may lose the last seconds of writes',
      tone: 'warn',
    });
    // An unknown code: the guarantee's own text, warn. Never green, even
    // when the text reads like the zero-loss one.
    expect(
      guaranteeBadge(
        view({
          guarantee_code: 'future' as never,
          guarantee: 'Zero loss on one failure',
        }),
      ),
    ).toEqual({
      word: 'Zero loss on one failure',
      tone: 'warn',
    });
    expect(guaranteeBadge(view({ guarantee_code: undefined as never, guarantee: '' }))).toEqual({ word: 'unknown', tone: 'warn' });

    expect(QUORUM).toEqual([
      ['etcd', 'etcd'],
      ['vault', 'Vault'],
      ['sentinel', 'Sentinel'],
    ]);
    expect(quorumBadge('etcd', { voters: 3, healthy: 3 })).toEqual({
      word: 'etcd 3/3',
      tone: 'success',
    });
    expect(quorumBadge('Vault', { voters: 3, healthy: 2 })).toEqual({
      word: 'Vault 2/3',
      tone: 'warn',
    });
    expect(quorumBadge('Vault', { voters: 3, healthy: 1 })).toEqual({
      word: 'Vault 1/3',
      tone: 'danger',
    });
    expect(quorumBadge('etcd', { voters: 4, healthy: 2 })).toEqual({
      word: 'etcd 2/4',
      tone: 'danger',
    });
    expect(quorumBadge('Sentinel', undefined)).toEqual({
      word: 'Sentinel 0/0',
      tone: 'danger',
    });
  });

  it('maintenance asks below 3 working servers', () => {
    // TestWebHAPage's case: n2 is in maintenance, so n1 leaves n3 and n4;
    // an agent never; 4 servers, none in maintenance: no.
    const maint = view({
      enabled: true,
      nodes: [
        hn('n1', 'server'),
        hn('n2', 'server', {
          maintenance: { since: 's', until: '2026-12-04T12:00:00Z' },
        }),
        hn('n3', 'server'),
        hn('n4', 'server'),
        hn('e1', 'agent'),
      ],
    });
    expect(needsConfirm(maint, 'n1')).toBe(true);
    expect(needsConfirm(maint, 'e1')).toBe(false);
    expect(
      needsConfirm(
        view({
          nodes: maint.nodes.map((n) => ({ ...n, maintenance: undefined })),
        }),
        'n2',
      ),
    ).toBe(false);
    // A server that isn't Ready doesn't count as working.
    expect(
      needsConfirm(
        view({
          nodes: [hn('a', 'server'), hn('b', 'server'), hn('c', 'server'), hn('d', 'server', { ready: false })],
        }),
        'a',
      ),
    ).toBe(true);
    // An unlisted node: no confirm (as ha.js).
    expect(needsConfirm(maint, 'zz')).toBe(false);
    expect(needsConfirm(view({ nodes: undefined as never }), 'n1')).toBe(false);
  });

  it('the HA header line', () => {
    const items = [
      { id: 'nodes', ok: true, text: '' },
      { id: 'watchdog', ok: false, text: 'n2' },
      { id: 'n_minus_1', ok: false, text: 'n3' },
    ];
    const kn = (id: string, site: string) => ({ id, kind: 'cluster-node', site }) as ServerView;
    const servers = [{ id: 'primary' } as ServerView, kn('n1', 'main'), kn('n2', 'main'), kn('n3', 'fsn'), kn('n4', '')];
    expect(haStatus(view({ enabled: true, checklist: items }), servers)).toBe(
      '4 cluster nodes on 2 sites · HA is on, 2 checklist items missing',
    );
    expect(haStatus(view({ enabled: false, checklist: items.slice(0, 2) }), servers.slice(0, 3))).toBe(
      '2 cluster nodes · HA is off, 1 checklist item missing',
    );
    expect(haStatus(view({ enabled: true, checklist: [items[0]!] }), servers)).toBe('4 cluster nodes on 2 sites · HA is on');
    // Without the servers list: the HA view's own nodes.
    expect(
      haStatus(
        view({
          enabled: true,
          nodes: [hn('n1', 'server'), hn('n3', 'server', { site: 'fsn' })],
        }),
      ),
    ).toBe('2 cluster nodes on 2 sites · HA is on');
    expect(haStatus(undefined, servers)).toBe('4 cluster nodes on 2 sites');
  });
});
