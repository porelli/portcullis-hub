/**
 * The instances that need attention, and the Apps nav item's red count
 * (the apps.html mockup): a drift item, a missing group, a failed last
 * operation or the error state.
 */
import type { DriftReport, InstanceView, MissingGroups, MissingGroupsItem, OpSummary } from '@portcullis/api';
import type { NavBadge } from '@portcullis/ui';
import { plural } from '../updates/format';

export function attentionIds(
  instances: InstanceView[],
  drift?: DriftReport,
  missing?: MissingGroups | MissingGroupsItem[],
  ops?: Record<string, OpSummary>
): Set<string> {
  const flagged = new Set<string>();
  for (const d of (drift && drift.items) || []) flagged.add(d.id);
  const items = Array.isArray(missing) ? missing : (missing && missing.instances) || [];
  for (const m of items) flagged.add(m.instance);

  const out = new Set<string>();
  for (const i of instances) {
    const op = ops && ops[i.id];
    const failed = !!op && !op.ok && !op.running;
    if (flagged.has(i.id) || failed || i.state === 'error') out.add(i.id);
  }
  return out;
}

export function appsNavBadges(n: number): NavBadge[] {
  return [
    {
      key: 'attention',
      tone: 'danger',
      count: n,
      label: plural(n, 'app instance') + (n === 1 ? ' needs' : ' need') + ' attention',
    },
  ];
}
