import { describe, expect, it } from 'vitest';
import {
  addLabel,
  chipNote,
  leaveWords,
  pendingNote,
  pickCandidates,
  submitProblem,
  type Picks,
} from '../lib/groups/picks';
import { FAMILY_GROUP, groupsDirectory, NEXTCLOUD, NEXTCLOUD_GROUP } from './groups-data';

const dir = groupsDirectory();
const picks = (users: string[], reason = ''): Picks => ({ group: NEXTCLOUD, users, until: '', reason });

describe('group picks', () => {
  it('labels and the pending note', () => {
    expect(addLabel(0)).toBe('Add');
    expect(addLabel(1)).toBe('Add 1 person');
    expect(addLabel(2)).toBe('Add 2 people');
    expect(pendingNote(0)).toBe('');
    expect(pendingNote(1)).toBe('1 person is picked but not added yet: press Add 1 person.');
    expect(pendingNote(2)).toBe('2 people are picked but not added yet: press Add 2 people.');
    expect(chipNote(NEXTCLOUD_GROUP, 'frank')).toBe('already matches the rule');
    expect(chipNote(NEXTCLOUD_GROUP, 'Dana')).toBe('doesn’t match the rule');
    expect(chipNote(FAMILY_GROUP, 'frank')).toBe('');
  });

  it('candidates: not protected, not already added', () => {
    // Rule group: carol and erin have active added-by-hand entries; frank's entry keeps him out, so he can be added.
    expect(pickCandidates(NEXTCLOUD_GROUP, dir)).toEqual(['alice', 'bob', 'dana', 'frank', 'gina', 'oldsam']);
    // Manual group: its members are already in.
    expect(pickCandidates(FAMILY_GROUP, dir)).toEqual(['alice', 'carol', 'frank', 'oldsam']);
  });

  it('leave words and submit problems', () => {
    expect(leaveWords(picks(['frank']))).toEqual({
      title: 'Leave without adding frank?',
      body: 'frank is picked but not added to users_nextcloud-family yet.',
      leave: 'Leave without adding',
    });
    expect(leaveWords(picks(['carol', 'frank'])).body).toBe(
      'carol, frank are picked but not added to users_nextcloud-family yet.'
    );
    expect(submitProblem(NEXTCLOUD_GROUP, picks([]))).toBe('Pick at least one person');
    expect(submitProblem(NEXTCLOUD_GROUP, picks(['frank'], '  '))).toBe(
      'users_nextcloud-family is rule-based: adding by hand needs a reason'
    );
    expect(submitProblem(NEXTCLOUD_GROUP, picks(['frank'], 'covering'))).toBe('');
    expect(submitProblem(FAMILY_GROUP, { group: 'family', users: ['frank'], until: '', reason: '' })).toBe('');
  });
});
