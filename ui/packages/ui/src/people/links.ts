/**
 * People links: person and group hrefs, absolute people/hub URLs, and ref hrefs for in_use refusals.
 */
import type { Session, InUseRef } from '@portcullis/api';
import { safeURL } from '../lib/safe-url';

const enc = encodeURIComponent;

/**
 * Person href: /people/?name=<enc>
 */
export function personHref(name: string): string {
  return `/people/?name=${enc(name)}`;
}

/**
 * Group href: /groups/?name=<enc>
 */
export function groupHref(name: string): string {
  return `/groups/?name=${enc(name)}`;
}

/**
 * Absolute people URL: people_url + path.
 * Used from other exports, never from location.host.
 * Returns '' when people_url isn't a usable absolute http(s) URL.
 */
export function peopleAbs(s: Session, path: string): string {
  const base = safeURL(s.people_url);
  if (!base) return '';
  return base.replace(/\/*$/, '') + path;
}

/**
 * Hub href: hub_url + path (old fragments map through @portcullis/routes' hub paths),
 * or '' when hub_url isn't safe.
 */
export function hubHref(s: Session, path: string): string {
  const base = safeURL(s.hub_url);
  if (!base) return '';
  return base.replace(/\/*$/, '') + path;
}

/**
 * Hub link props: {target: '_blank', rel: 'noopener noreferrer'} when newTab, else {}.
 */
export function hubLinkProps(newTab: boolean): {
  target?: string;
  rel?: string;
} {
  return newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {};
}

/**
 * People-side ref href for an in_use refusal's by refs.
 * group → groupHref, person → personHref, instance → hubHref,
 * anything else → undefined (rendered as <Mono> text).
 */
export function peopleRefHref(s: Session, ref: InUseRef): string | undefined {
  switch (ref.kind) {
    case 'group':
      return groupHref(ref.id);
    case 'person':
      return personHref(ref.id);
    case 'instance': {
      const href = hubHref(s, `/apps/instance/?id=${enc(ref.id)}`);
      return href || undefined;
    }
    default:
      return undefined;
  }
}
