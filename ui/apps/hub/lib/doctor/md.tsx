/**
 * The Doctor's small markdown (doctor.js md()): `code` → <code> and
 * *emphasis* → <em>, with the old regexes. Every other character stays a
 * text node: server text that looks like HTML is shown as written, and no
 * element but <code> and <em> is ever created (never raw HTML).
 *
 * Code spans are found first; emphasis only in the text between them, so a
 * `*.example.org` inside code stays literal.
 */
import * as React from 'react';

const CODE = '`([^`]+)`';
const EM = '\\*([^*\\s][^*]*)\\*';

/** Each match of pattern in text through wrap, the text between through rest. */
function split(text: string, pattern: string, wrap: (inner: string) => void, rest: (s: string) => void) {
  let last = 0;
  for (const m of text.matchAll(new RegExp(pattern, 'g'))) {
    if (m.index > last) rest(text.slice(last, m.index));
    wrap(m[1]!);
    last = m.index + m[0].length;
  }
  if (last < text.length) rest(text.slice(last));
}

/** text as React nodes: strings, <code> and <em> only. */
export function mdNodes(text: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const plain = (s: string) => {
    out.push(s);
  };
  const em = (s: string) => {
    out.push(<em key={out.length}>{s}</em>);
  };
  const code = (s: string) => {
    out.push(<code key={out.length}>{s}</code>);
  };
  split(text || '', CODE, code, (s) => split(s, EM, em, plain));
  return out;
}
