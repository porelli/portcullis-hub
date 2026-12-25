/**
 * prettyJSONText(s): the confirm page's arguments, indented (plan 8 Review
 * Focus 2). The Hub sends canonical JSON with every hidden character already
 * written as `\uXXXX` text, so the text is never parsed (JSON.parse would
 * turn `\u202E` back into a raw RLO): it is tokenized as it is.
 *
 * - A string token runs from `"` to the next unescaped `"` and is copied
 *   byte for byte.
 * - Outside strings, only whitespace is inserted (and the input's own
 *   whitespace dropped): a newline and two spaces per depth after `{`, `[`
 *   and `,`; a newline before `}` and `]`; a space after a key's colon.
 *   An empty `{}` or `[]` stays on one line.
 * - Any tokenizer error (an unterminated string, unbalanced brackets, a
 *   token where none belongs, an unknown word) returns `s` unchanged.
 */

const WS = new Set([' ', '\t', '\n', '\r']);
const SCALAR_CHAR = /[A-Za-z0-9+\-.]/;
const SCALAR = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)$/;

class Malformed extends Error {}

/** What came last: a complete value, or a token after which a value must come. */
type Prev = 'start' | 'open' | 'comma' | 'colon' | 'value';

export function prettyJSONText(s: string): string {
  try {
    return pretty(s);
  } catch (e) {
    if (e instanceof Malformed) return s;
    throw e;
  }
}

function pretty(s: string): string {
  let out = '';
  const stack: ('{' | '[')[] = [];
  let prev: Prev = 'start';
  // Inside an object: whether the next string is a key.
  const expectKey = () => stack[stack.length - 1] === '{' && (prev === 'open' || prev === 'comma');
  const nl = () => '\n' + '  '.repeat(stack.length);
  const needValue = () => {
    if (prev === 'value') throw new Malformed();
    if (prev === 'start' && out !== '') throw new Malformed();
  };

  let i = 0;
  const skipWS = () => {
    while (i < s.length && WS.has(s[i]!)) i++;
  };

  while (true) {
    skipWS();
    if (i >= s.length) break;
    const c = s[i]!;

    if (c === '"') {
      const key = expectKey();
      if (!key) {
        needValue();
        if (stack[stack.length - 1] === '{' && prev !== 'colon') throw new Malformed();
      }
      let j = i + 1;
      while (j < s.length && s[j] !== '"') j += s[j] === '\\' ? 2 : 1;
      if (j >= s.length) throw new Malformed();
      out += s.slice(i, j + 1);
      i = j + 1;
      if (key) {
        skipWS();
        if (s[i] !== ':') throw new Malformed();
        out += ': ';
        i++;
        prev = 'colon';
      } else {
        prev = 'value';
      }
      continue;
    }

    if (c === '{' || c === '[') {
      needValue();
      if (stack[stack.length - 1] === '{' && prev !== 'colon') throw new Malformed();
      const close = c === '{' ? '}' : ']';
      i++;
      skipWS();
      if (s[i] === close) {
        out += c + close;
        i++;
        prev = 'value';
        continue;
      }
      stack.push(c);
      out += c + nl();
      prev = 'open';
      continue;
    }

    if (c === '}' || c === ']') {
      const open = stack.pop();
      if (prev !== 'value' || open === undefined || (open === '{') !== (c === '}')) throw new Malformed();
      out += nl() + c;
      i++;
      prev = 'value';
      continue;
    }

    if (c === ',') {
      if (prev !== 'value' || stack.length === 0) throw new Malformed();
      out += ',' + nl();
      i++;
      prev = 'comma';
      continue;
    }

    if (SCALAR_CHAR.test(c)) {
      needValue();
      if (stack[stack.length - 1] === '{' && prev !== 'colon') throw new Malformed();
      let j = i;
      while (j < s.length && SCALAR_CHAR.test(s[j]!)) j++;
      const word = s.slice(i, j);
      if (!SCALAR.test(word)) throw new Malformed();
      out += word;
      i = j;
      prev = 'value';
      continue;
    }

    throw new Malformed();
  }

  if (stack.length !== 0 || prev !== 'value') throw new Malformed();
  return out;
}
