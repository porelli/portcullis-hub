import { describe, it, expect } from 'vitest';
import { MAX_BYTES, sizeError } from './dist-size.mjs';

describe('sizeError', () => {
  it('has a ceiling for each of the three exports', () => {
    expect(Object.keys(MAX_BYTES).sort()).toEqual(['hub', 'people', 'vpn']);
    for (const v of Object.values(MAX_BYTES)) expect(Number.isInteger(v) && v > 0).toBe(true);
  });

  it('passes an export at or under its ceiling', () => {
    expect(sizeError('vpn', MAX_BYTES.vpn)).toBe('');
    expect(sizeError('hub', 1)).toBe('');
  });

  it('fails an export over its ceiling', () => {
    expect(sizeError('vpn', MAX_BYTES.vpn + 1)).toBe(
      `vpn: the export is ${MAX_BYTES.vpn + 1} bytes, over its ceiling of ${MAX_BYTES.vpn} (dist-size.mjs MAX_BYTES)`
    );
  });

  it('fails an export without a ceiling (never passes unchecked)', () => {
    expect(sizeError('admin', 10)).toBe('admin: no size ceiling in MAX_BYTES (dist-size.mjs)');
    expect(sizeError('toString', 10)).toBe('toString: no size ceiling in MAX_BYTES (dist-size.mjs)');
    expect(sizeError('__proto__', 10)).toBe('__proto__: no size ceiling in MAX_BYTES (dist-size.mjs)');
  });
});
