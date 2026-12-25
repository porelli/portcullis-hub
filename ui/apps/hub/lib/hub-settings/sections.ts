/**
 * The Hub's Settings tabs (the old #settings sections, TestSettingsSectionsOrder),
 * in this order, and the ?section= rules: an unknown section is Sign-in,
 * replaced in the history; no section is the one shown last in this page load.
 */
import { Bot, GitBranch, Globe, Folder, LogIn, Mail, Server, Terminal } from 'lucide-react';

export const SECTIONS = [
  ['signin', 'Sign-in', LogIn],
  ['network', 'Network', Globe],
  ['storage', 'Storage', Folder],
  ['mail', 'Mail', Mail],
  ['ai', 'AI', Bot],
  ['servers', 'Servers', Server],
  ['ssh', 'SSH', Terminal],
  ['sources', 'Template sources', GitBranch],
] as const;

export type SectionId = (typeof SECTIONS)[number][0];

function isSection(q: string): q is SectionId {
  return SECTIONS.some(([id]) => id === q);
}

/**
 * ?section=: null or '' → the last one shown (else Sign-in); a known id →
 * itself; anything else (an old section such as "updates", garbage) →
 * Sign-in with replace: true (the URL is replaced, not pushed).
 */
export function sectionOf(q: string | null, last: SectionId | null): { section: SectionId; replace: boolean } {
  if (q === null || q === '') return { section: last ?? 'signin', replace: false };
  if (isSection(q)) return { section: q, replace: false };
  return { section: 'signin', replace: true };
}

// For this page load only: never stored.
let last: SectionId | null = null;

export function rememberSection(s: SectionId): void {
  last = s;
}

export function lastSection(): SectionId | null {
  return last;
}

/** /settings/?section=<s>[&<extra>…], the extra parameters encoded. */
export function sectionHref(s: SectionId, extra?: Record<string, string>): string {
  const u = new URLSearchParams({ section: s });
  for (const [k, v] of Object.entries(extra ?? {})) u.set(k, v);
  return '/settings/?' + u.toString();
}
