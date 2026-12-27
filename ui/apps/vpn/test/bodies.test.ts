import { describe, it, expect } from 'vitest';
import { addBody, renewBody, nameProblem, NAME_PROBLEM } from '../lib/bodies';

const PROOF = { code: 'c', code_verifier: 'v', nonce: 'n' };

describe('the VPN page’s request bodies', () => {
  it('only the name, the public key and the proof', () => {
    const add = addBody('bob-phone', 'PUB', PROOF);
    expect(Object.keys(add).sort()).toEqual(['code', 'code_verifier', 'name', 'nonce', 'public_key']);
    expect(add).toEqual({ name: 'bob-phone', public_key: 'PUB', code: 'c', code_verifier: 'v', nonce: 'n' });
    const renew = renewBody('PUB', PROOF);
    expect(Object.keys(renew).sort()).toEqual(['code', 'code_verifier', 'nonce', 'public_key']);
    // Extra keys on the proof never reach a body.
    const wide = { ...PROOF, privateKey: 'SECRET' } as typeof PROOF;
    expect(JSON.stringify(addBody('x', 'PUB', wide))).not.toContain('SECRET');
    expect(JSON.stringify(renewBody('PUB', wide))).not.toContain('SECRET');
  });

  it('nameProblem: 1–64 characters after trim', () => {
    expect(NAME_PROBLEM).toBe('Name the device (1–64 characters).');
    expect(nameProblem('')).toBe(NAME_PROBLEM);
    expect(nameProblem('   ')).toBe(NAME_PROBLEM);
    expect(nameProblem('a'.repeat(65))).toBe(NAME_PROBLEM);
    expect(nameProblem('a'.repeat(64))).toBe('');
    expect(nameProblem(' a ')).toBe('');
  });
});
