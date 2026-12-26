import { describe, it, expect } from 'vitest';
import { accountsText, formOf, grantBody, ttlProblem, words, TTL_PROBLEM } from '../lib/ssh-delegated';
import { GRANTS, HGS } from './ssh-delegated-fixtures';

describe('ssh-delegated model', () => {
  it('body: own account first, words split, sudo none', () => {
    expect(grantBody({ group: ' kids ', host_group: 'lab', own: true, shared: 'deploy, ci', ttl: '8' })).toEqual({
      group: 'kids',
      host_group: 'lab',
      accounts: ['{username}', 'deploy', 'ci'],
      sudo: 'none',
      ttl_hours: 8,
    });
    expect(
      grantBody({ group: 'kids', host_group: 'lab', own: false, shared: ' deploy  ci,,x ', ttl: '0' }).accounts
    ).toEqual(['deploy', 'ci', 'x']);
    expect(words('a, b c')).toEqual(['a', 'b', 'c']);
  });

  it('lifetime bounds', () => {
    for (const bad of ['20', '-1', '1.5', '13', '', 'x']) expect(ttlProblem(bad), bad).toBe(TTL_PROBLEM);
    expect(TTL_PROBLEM).toBe('Use 0 to 12 hours.');
    for (const ok of ['0', '1', '12', ' 8 ']) expect(ttlProblem(ok), ok).toBe('');
  });

  it('formOf: a new grant, or the grant’s fields', () => {
    expect(formOf(null, HGS)).toEqual({ group: '', host_group: 'lab', own: true, shared: '', ttl: '0' });
    expect(formOf(GRANTS[1]!, HGS)).toEqual({
      group: 'helpers',
      host_group: 'lab',
      own: true,
      shared: 'deploy',
      ttl: '0',
    });
    expect(formOf(null, [])).toMatchObject({ host_group: '' });
  });

  it('accountsText: {username} is own account', () => {
    expect(accountsText(['{username}', 'deploy'])).toBe('own account, deploy');
    expect(accountsText(undefined)).toBe('');
  });
});
