import { describe, it, expect } from 'vitest';
import type { InstanceView } from '@portcullis/api';
import { attentionIds, appsNavBadges } from '../lib/apps/attention';
import { appsInstances, appsDrift, appsMissingGroups, appsOps, fixtureInstance } from './fixtures/apps';

describe('attentionIds', () => {
  it('gives the fixture its two', () => {
    expect(attentionIds(appsInstances, appsDrift, appsMissingGroups, appsOps)).toEqual(new Set(['gitea', 'homeassistant']));
  });

  it('counts each reason on its own', () => {
    const one = (o: Partial<InstanceView>): InstanceView[] => [{ ...fixtureInstance('immich'), ...o }];
    expect(attentionIds(appsInstances)).toEqual(new Set(['homeassistant'])); // state error only
    expect(attentionIds(one({}), appsDrift)).toEqual(new Set());
    expect(attentionIds(one({ id: 'gitea' }), appsDrift)).toEqual(new Set(['gitea']));
    expect(attentionIds(one({ id: 'homeassistant', state: 'enabled' }), undefined, appsMissingGroups)).toEqual(
      new Set(['homeassistant'])
    );
    // The missing-groups list itself is accepted too.
    expect(attentionIds(one({ id: 'homeassistant', state: 'enabled' }), undefined, appsMissingGroups.instances)).toEqual(
      new Set(['homeassistant'])
    );
    // A failed last op; a running one is not a failure.
    expect(attentionIds(one({ id: 'homeassistant', state: 'enabled' }), undefined, undefined, appsOps)).toEqual(
      new Set(['homeassistant'])
    );
    expect(attentionIds(one({ id: 'jellyfin' }), undefined, undefined, appsOps)).toEqual(new Set());
  });

  it('ignores reports about instances that are gone', () => {
    expect(attentionIds([], appsDrift, appsMissingGroups, appsOps)).toEqual(new Set());
  });
});

describe('appsNavBadges', () => {
  it('is a red count with its words', () => {
    expect(appsNavBadges(2)).toEqual([{ key: 'attention', tone: 'danger', count: 2, label: '2 app instances need attention' }]);
    expect(appsNavBadges(1)[0]?.label).toBe('1 app instance needs attention');
  });
});
