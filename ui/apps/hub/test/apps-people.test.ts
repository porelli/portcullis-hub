import { describe, it, expect } from 'vitest';
import { peopleGroupHref, peopleInviteHref } from '../lib/apps/people';

const people = 'https://people.example.test/';

describe('people app links', () => {
  it('groups list, one group (encoded) and the invite form', () => {
    expect(peopleGroupHref(people)).toBe('https://people.example.test/#groups');
    expect(peopleGroupHref(people, 'users_homeassistant')).toBe('https://people.example.test/#groups/users_homeassistant');
    expect(peopleGroupHref(people, 'a b/#c')).toBe('https://people.example.test/#groups/a%20b%2F%23c');
    expect(peopleInviteHref(people)).toBe('https://people.example.test/#invite');
  });
});
