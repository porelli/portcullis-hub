/** Plan 9c Task 7: a parse error's byte span as string indices (Review Focus 2). */
import { describe, it, expect } from 'vitest';
import { byteColToIndex, errorRange } from '../lib/rules/span';

describe('rule error span', () => {
  it('byte columns to indices, clamped', () => {
    const t = 'city is "Mílan" or team in ("family", "gue';
    // í is two bytes: byte column 12 (l) is index 11.
    expect(byteColToIndex(t, 1)).toBe(0);
    expect(byteColToIndex(t, 12)).toBe(11);
    // The unterminated "gue: bytes 40..44 (len 43 bytes + 1).
    const r = errorRange(t, 40, 44);
    expect(t.slice(r.start, r.end)).toBe('"gue');
    // end past the text clamps to its end.
    expect(errorRange(t, 40, 400)).toEqual(r);
    // No end (or 0): one character at column.
    expect(t.slice(errorRange(t, 40).start, errorRange(t, 40).end)).toBe('"');
    expect(errorRange(t, 40, 0)).toEqual(errorRange(t, 40));
    // A multi-byte character at column is one character.
    expect(t.slice(errorRange(t, 11).start, errorRange(t, 11).end)).toBe('í');
    // End of input: an empty span at the end.
    expect(errorRange('city =', 7, 7)).toEqual({ start: 6, end: 6 });
    expect(errorRange('', 1, 2)).toEqual({ start: 0, end: 0 });
    // A column past the text clamps.
    expect(errorRange('abc', 99)).toEqual({ start: 3, end: 3 });
  });
});
