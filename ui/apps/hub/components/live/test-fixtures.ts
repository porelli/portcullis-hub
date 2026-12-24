/**
 * The Live page's test fixtures: the old node tests' views
 * (internal/httpapi/webui_live_test.go: liveView, the failing one and the
 * empties), with Task 3's op labels, and a fixed clock at their
 * generated_at (18 Dec 2026, 14:30 UTC).
 */
import type { LiveOp, LiveView } from '@portcullis/api';

export const NOW = Date.parse('2026-12-18T14:30:00Z');

function op(o: Partial<LiveOp> & Pick<LiveOp, 'key' | 'op' | 'op_id' | 'target_label' | 'target_kind' | 'actor_label'>): LiveOp {
  return { step: '', index: 0, total: 0, at: '2026-12-18T14:29:00Z', actor: '', stoppable: false, stopping: false, link: '', ...o };
}

/**
 * liveView: hostile names everywhere, an impersonated session, a person
 * being impersonated with no session matched, the sign-ins with an unknown
 * account's failures, a quiet app.
 */
export function liveView(): LiveView {
  return {
    generated_at: '2026-12-18T14:30:00Z',
    people: {
      rows: [
        { user: 'carol', by: 'root', impersonated_by: '', sessions: 1, started: '2026-12-18T14:20:00Z', last_access: '2026-12-18T14:29:00Z', active: true },
        { user: '<img src=x onerror=alert(1)>', by: '', impersonated_by: '', sessions: 2, started: '2026-12-18T11:30:00Z', last_access: '2026-12-18T14:29:30Z', active: true },
        { user: 'dave', by: '', impersonated_by: 'root', sessions: 1, started: '2026-12-18T10:00:00Z', last_access: '2026-12-18T14:00:00Z', active: false },
      ],
      sessions: 4,
      total: 4,
      truncated: false,
      marks_partial: true,
    },
    impersonations: [
      { id: 'abababababababababababababababab', admin: 'root', person: 'carol', reason: '<b>help</b>', started: '2026-12-18T14:20:00Z', until: '2026-12-18T14:50:00Z' },
    ],
    apps: {
      rows: [
        {
          instance: 'grafana',
          name: 'Grafana <script>x</script>',
          opened: [{ user: 'carol', at: '2026-12-18T14:27:00Z', by: 'root' }],
          net_rx_bps: 2048,
          net_tx_bps: null,
          net_partial: false,
          oidc_active: 2,
          oidc_offline: 1,
          quiet: false,
        },
        { instance: 'vikunja', name: 'Vikunja', opened: [], net_rx_bps: 10, net_tx_bps: 10, net_partial: false, oidc_active: null, oidc_offline: null, quiet: true },
      ],
      incomplete: true,
      partial: true,
    },
    ops: [
      op({
        key: 'grafana',
        instance: 'grafana',
        name: 'Grafana',
        op: 'enable',
        op_id: 'o1',
        step: 'Start <i>',
        index: 2,
        total: 3,
        at: '2026-12-18T14:29:00Z',
        stoppable: true,
        target_label: 'Grafana',
        target_kind: 'instance',
        actor_label: 'schedule',
      }),
      op({
        key: '_updates',
        op: 'update_batch',
        op_id: 'o2',
        at: '2026-12-18T14:28:00Z',
        link: '#updates',
        target_label: 'the update batch',
        target_kind: 'updates',
        actor_label: 'the maintenance window',
        open: { route: '/updates/', label: 'Open' },
      }),
    ],
    failed_ops: [
      op({
        key: 'chat',
        instance: 'chat',
        name: 'Chat',
        op: 'backup',
        op_id: 'o3',
        step: 'Archive',
        index: 1,
        total: 1,
        at: '2026-12-18T14:00:00Z',
        actor: 'root',
        error: 'disk <full>',
        target_label: 'Chat',
        target_kind: 'instance',
        actor_label: 'root',
      }),
    ],
    signins: {
      events: [
        { at: '2026-12-18T14:25:00Z', user: 'alice', kind: 'sign_in', methods: ['security_key'], error: '', by: '' },
        { at: '2026-12-18T14:24:00Z', user: 'dave', kind: 'failed', methods: ['password'], error: 'wrong password', by: '' },
        { at: '2026-12-18T14:20:00Z', user: 'carol', kind: 'impersonation', methods: [], error: '', by: 'root' },
        { at: '2026-12-18T14:10:00Z', user: '', removed: true, kind: 'sign_in', methods: [], error: '', by: '' },
        { at: '2026-12-18T14:05:00Z', user: '', unresolved: true, kind: 'sign_in', methods: [], error: '', by: '' },
      ],
      truncated: false,
      failures: 3,
      failures_incomplete: false,
      unknown_failures: 2,
      failed_ips: [{ ip: '203.0.113.7', count: 2 }],
    },
    extras: { vpn_online: 3, ai_active: null, ai_incomplete: false },
  };
}

/** TestLiveSectionsErrors' view: every source but the ops fails. */
export function failingView(): LiveView {
  return {
    generated_at: '2026-12-18T14:30:00Z',
    people: { rows: [], sessions: 0, total: -1, truncated: false, marks_partial: false, error: 'keycloak auth failed: HTTP 503' },
    impersonations: [],
    apps: {
      rows: [
        { instance: 'grafana', name: 'Grafana', opened: [], net_rx_bps: null, net_tx_bps: null, net_partial: false, oidc_active: null, oidc_offline: null, quiet: true },
      ],
      opened_error: 'opened log: stat /gg: no such file',
      net_error: 'the usage sampler has no sample yet',
      incomplete: false,
      partial: false,
    },
    ops: [],
    failed_ops: [],
    signins: {
      events: [],
      truncated: false,
      failures: 0,
      failures_incomplete: false,
      unknown_failures: 0,
      failed_ips: [],
      error: 'read the realm login events: HTTP 500',
      failures_error: 'HTTP 500',
    },
    extras: { vpn_online: null, vpn_error: 'status.json: stale', ai_active: 0, ai_incomplete: false },
  };
}

/** TestLiveSectionsErrors' empties: real empties, with the fields the old view left out. */
export function emptyView(): LiveView {
  return {
    people: { rows: [], sessions: 0, total: 0 },
    impersonations: [],
    apps: { rows: [] },
    ops: [],
    failed_ops: [],
    signins: { events: [], failures: 0, failed_ips: [] },
    extras: {},
  } as unknown as LiveView;
}
