import { describe, it, expect } from 'vitest';
import { FINAL, ID_RE, finalWords, matches, relativeIn } from './confirm-model';

describe('confirm model', () => {
  it('typed check trims and is exact', () => {
    expect(matches(' AI App ', 'AI App')).toBe(true);
    expect(matches('AI App', 'AI App')).toBe(true);
    expect(matches('ai app', 'AI App')).toBe(false);
    expect(matches('AI  App', 'AI App')).toBe(false);
    // An empty typed never matches, not even an empty input.
    expect(matches('', '')).toBe(false);
    expect(matches('  ', '')).toBe(false);
    expect(matches('anything', '')).toBe(false);
    // The phrase holds an escape as text (the Hub's VisibleText): only those characters match.
    const typed = 'graf\\u200Dana';
    // The escape is six characters of text: 13 in all (plan Review Focus 4 says "eleven": a miscount).
    expect(typed).toHaveLength(13);
    expect(matches('graf\\u200Dana', typed)).toBe(true);
    expect(matches('grafana', typed)).toBe(false);
    expect(matches('graf\u200Dana', typed)).toBe(false);
  });

  it('ID_RE: base32 letters and digits 2-7 with dashes, 1 to 64', () => {
    expect(ID_RE.test('7Q2M-KDWX')).toBe(true);
    expect(ID_RE.test('a'.repeat(64))).toBe(true);
    expect(ID_RE.test('a'.repeat(65))).toBe(false);
    expect(ID_RE.test('')).toBe(false);
    expect(ID_RE.test('ABC1')).toBe(false);
    expect(ID_RE.test('ABC8')).toBe(false);
    expect(ID_RE.test('../x')).toBe(false);
    expect(ID_RE.test('a b')).toBe(false);
    expect(ID_RE.test('a/b')).toBe(false);
  });

  it('relativeIn: minutes, then seconds; nothing once passed', () => {
    const now = Date.parse('2026-12-22T10:43:30Z');
    expect(relativeIn('2026-12-22T10:53:10Z', now)).toBe('(in 9 min)');
    expect(relativeIn('2026-12-22T10:44:30Z', now)).toBe('(in 1 min)');
    expect(relativeIn('2026-12-22T10:44:10Z', now)).toBe('(in 40 s)');
    expect(relativeIn('2026-12-22T10:43:30.500Z', now)).toBe('(in 1 s)');
    expect(relativeIn('2026-12-22T10:43:30Z', now)).toBe('');
    expect(relativeIn('2026-12-22T10:40:00Z', now)).toBe('');
    expect(relativeIn('nonsense', now)).toBe('');
  });

  it('final words per state', () => {
    const view = { expires: '2026-12-22T10:53:10Z', decided_at: '2026-12-22T10:44:02Z' };
    // In the Hub zone (Rome, UTC+1), never the browser's.
    const zone = 'Europe/Rome';
    expect(FINAL.approved(view, zone)).toEqual({
      main: 'Approved. Go back to your AI client and ask it to try again.',
      sub: 'This approval works once, for exactly these arguments, until 11:53.',
    });
    expect(FINAL.declined(view, zone)).toEqual({ main: 'Declined. Nothing was done.' });
    expect(FINAL.expired(view, zone)).toEqual({
      main: 'This confirmation expired at 11:53. Nothing was done.',
      sub: 'Ask your AI client to try again: it gets a new link.',
    });
    expect(FINAL.consumed(view, zone)).toEqual({
      main: 'This approval was already used.',
      sub: "The AI client ran the action at 11:44. There's nothing to do here.",
    });
    expect(FINAL.consumed({ expires: view.expires }, zone)).toEqual({
      main: 'This approval was already used.',
      sub: "There's nothing to do here.",
    });
    expect(finalWords('declined', view, zone).main).toBe('Declined. Nothing was done.');
    // Any other state: the old text.
    expect(finalWords('pending', view, zone)).toEqual({
      main: 'This confirmation is pending. There is nothing to do here.',
    });
    expect(finalWords('revoked', view, zone)).toEqual({
      main: 'This confirmation is revoked. There is nothing to do here.',
    });
  });
});
