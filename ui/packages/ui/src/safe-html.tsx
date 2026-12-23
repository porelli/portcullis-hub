'use client';

/**
 * <SafeHtml html className?>: HTML the Hub sanitised (a template's long
 * description and sign-in notes: the old UI set them with innerHTML).
 * Server data is never set as raw HTML (the spec bans it): it is parsed
 * with DOMParser (an inert document: no script runs, nothing loads) and
 * rebuilt as React elements from an allowlist.
 *
 * - Allowed: p, br, ul, ol, li, strong, b, em, i, code, pre, blockquote,
 *   h3, h4 and a, with no attributes at all;
 * - an a keeps only an http: or https: href (absolute; a protocol-relative
 *   or relative one is dropped), opened with target="_blank"
 *   rel="noopener noreferrer"; without one it is its text;
 * - any other element keeps its text and loses its tag;
 * - script and style are dropped with their text.
 */
import * as React from 'react';
import { cn } from './lib/utils';

const ALLOWED = new Set(['p', 'br', 'ul', 'ol', 'li', 'strong', 'b', 'em', 'i', 'code', 'pre', 'blockquote', 'h3', 'h4', 'a']);
const DROPPED = new Set(['script', 'style']);

/** An absolute http(s) URL, normalised by the URL parser; else null. */
export function safeLinkHref(raw: string | null): string | null {
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw); // no base: a relative or protocol-relative href throws
  } catch {
    return null;
  }
  return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
}

function rebuild(nodes: NodeListOf<ChildNode>): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  nodes.forEach((n, i) => {
    if (n.nodeType === Node.TEXT_NODE) {
      out.push(n.textContent);
      return;
    }
    if (n.nodeType !== Node.ELEMENT_NODE) return; // comments and the rest
    const el = n as Element;
    const tag = el.localName;
    if (DROPPED.has(tag)) return;
    const kids = rebuild(el.childNodes);
    if (!ALLOWED.has(tag) || el.namespaceURI !== 'http://www.w3.org/1999/xhtml') {
      out.push(<React.Fragment key={i}>{kids}</React.Fragment>);
      return;
    }
    if (tag === 'a') {
      const href = safeLinkHref(el.getAttribute('href'));
      out.push(
        href ? (
          <a key={i} href={href} target="_blank" rel="noopener noreferrer">
            {kids}
          </a>
        ) : (
          <React.Fragment key={i}>{kids}</React.Fragment>
        )
      );
      return;
    }
    out.push(tag === 'br' ? <br key={i} /> : React.createElement(tag, { key: i }, ...kids));
  });
  return out;
}

const PROSE =
  'space-y-2 text-sm leading-relaxed [&_a]:text-accent [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_code]:font-mono [&_code]:text-[0.9em] [&_h3]:font-semibold [&_h4]:font-semibold [&_ol]:list-decimal [&_ol]:pl-5 [&_pre]:overflow-x-auto [&_pre]:rounded [&_pre]:bg-surface-2 [&_pre]:p-2 [&_ul]:list-disc [&_ul]:pl-5';

export function SafeHtml({ html, className }: { html: string; className?: string }) {
  const nodes = React.useMemo(() => {
    if (typeof DOMParser === 'undefined') return null; // the export's pre-render
    return rebuild(new DOMParser().parseFromString(html, 'text/html').body.childNodes);
  }, [html]);
  return <div className={cn(PROSE, className)}>{nodes}</div>;
}
