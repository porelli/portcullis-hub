import { describe, it, expect } from 'vitest';
import { prettyJSONText } from './pretty-json';

/** Every JSON whitespace character outside a string removed; strings copied as they are. */
function removeWhitespaceOutsideStrings(s: string): string {
  let out = '';
  let inString = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (inString) {
      out += c;
      if (c === '\\') {
        out += s[i + 1] ?? '';
        i++;
      } else if (c === '"') {
        inString = false;
      }
      continue;
    }
    if (c === '"') {
      inString = true;
      out += c;
    } else if (c !== ' ' && c !== '\n' && c !== '\t' && c !== '\r') {
      out += c;
    }
  }
  return out;
}

describe('prettyJSONText', () => {
  it('escapes stay text; whitespace only', () => {
    // The six-character escapes as text (the Hub's VisibleText), never decoded.
    const input = '{"name":"repo\\u202E1-txt.exe\\u200D","n":[1,{}]}';
    expect(input).toContain('\\u202E');
    const out = prettyJSONText(input);
    expect(out).toBe('{\n  "name": "repo\\u202E1-txt.exe\\u200D",\n  "n": [\n    1,\n    {}\n  ]\n}');
    expect(out).toContain('\\u202E');
    expect(out).toContain('\\u200D');
    expect(out).not.toContain('\u202E');
    expect(out).not.toContain('\u200D');
    expect(removeWhitespaceOutsideStrings(out)).toBe(input);

    // A string holding { or , or an escaped \" is untouched.
    const tricky = '{"a":"x{y,z}[1,2]:","b":"say \\"hi\\", {ok}","c":"\\\\"}';
    const t = prettyJSONText(tricky);
    expect(t).toContain('"x{y,z}[1,2]:"');
    expect(t).toContain('"say \\"hi\\", {ok}"');
    expect(t).toContain('"\\\\"');
    expect(removeWhitespaceOutsideStrings(t)).toBe(tricky);

    // Empty objects and arrays stay on one line, at the top too.
    expect(prettyJSONText('{}')).toBe('{}');
    expect(prettyJSONText('[]')).toBe('[]');
    expect(prettyJSONText('{"a":[],"b":{}}')).toBe('{\n  "a": [],\n  "b": {}\n}');
    expect(prettyJSONText('{"n":-1.5e3,"t":true,"f":false,"z":null}')).toBe(
      '{\n  "n": -1.5e3,\n  "t": true,\n  "f": false,\n  "z": null\n}'
    );
  });

  it('malformed input comes back verbatim', () => {
    for (const s of [
      'not json {',
      'not json',
      '{"a":1',
      '{"a":1}}',
      '{"a" 1}',
      '[1 2]',
      '{"a":"unterminated}',
      '{"a":1,}',
      '[1,]',
      '{"a":[1}',
      '{"a":tru}',
      '{"a":01}',
      '1}',
      '',
      '{}{}',
      '"a":1',
    ]) {
      expect(prettyJSONText(s)).toBe(s);
    }
  });
});
