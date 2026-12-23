import { describe, it, expect } from 'vitest';
import { fullDate, shortDate, sizeText } from '../lib/instance/format';

const at = (y: number, mo: number, d: number, h: number, m: number) => new Date(y, mo, d, h, m).toISOString();

describe('the Overview formats', () => {
  it('dates as drawn, on the local clock', () => {
    expect(fullDate(at(2026, 11, 22, 7, 41))).toBe('22 Dec 2026, 07:41');
    expect(shortDate(at(2026, 11, 22, 3, 0), new Date(2026, 11, 22, 12, 0))).toBe('22 Dec 03:00');
    expect(shortDate(at(2025, 0, 5, 23, 9), new Date(2026, 11, 22, 12, 0))).toBe('5 Jan 2025 23:09');
    expect(fullDate('not a date')).toBe('not a date');
    expect(shortDate(undefined)).toBe('');
  });

  it('sizes in decimal units', () => {
    expect(sizeText(2_400_000_000)).toBe('2.4 GB');
    expect(sizeText(512)).toBe('512 B');
    expect(sizeText(1500)).toBe('1.5 kB');
    expect(sizeText(0)).toBe('0 B');
    expect(sizeText(undefined)).toBe('');
    expect(sizeText(-1)).toBe('');
  });
});
