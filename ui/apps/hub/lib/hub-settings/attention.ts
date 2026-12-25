/**
 * The Settings attention counts (GET /api/nav-counts' settings, contract
 * §11.7): the sidebar's Settings badge and each tab's own. No badge when
 * the counts are null (a read error, or a caller who can't read them) or
 * 0: nothing ever reads "0", and a failed read never blocks the page.
 */
import type { QueryClient } from '@tanstack/react-query';
import type { NavCounts, SettingsTabAttention } from '@portcullis/api';
import type { NavBadge } from '@portcullis/ui';
import { NAV_COUNTS_KEY } from '../nav/queries';
import { SECTIONS, type SectionId } from './sections';

type Tone = 'warn' | 'danger';

/** danger stays danger; anything else with a count (warn, '', an unknown tone) is warn: a nonzero count is never hidden. */
const toneOf = (t: unknown): Tone => (t === 'danger' ? 'danger' : 'warn');

const known = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;

function tabOf(n: NavCounts | undefined, s: SectionId): SettingsTabAttention | undefined {
  const tabs = n?.settings?.tabs;
  if (!tabs || !Object.prototype.hasOwnProperty.call(tabs, s)) return undefined;
  return tabs[s];
}

const reasonsOf = (t: SettingsTabAttention | undefined): string[] =>
  Array.isArray(t?.reasons) ? t.reasons.filter((r): r is string => typeof r === 'string') : [];

/**
 * The sidebar's Settings badge: [{key:'settings', tone, count, label}],
 * label "<n> setting(s) need attention: <every tab's reasons, in SECTIONS
 * order, joined with ', '>"; undefined when the counts are null or 0.
 */
export function settingsNavBadges(n?: NavCounts): NavBadge[] | undefined {
  const s = n?.settings;
  if (!s || !known(s.count)) return undefined;
  const reasons = SECTIONS.flatMap(([id]) => reasonsOf(tabOf(n, id)));
  const head = s.count === 1 ? '1 setting needs attention' : `${s.count} settings need attention`;
  const label = reasons.length ? `${head}: ${reasons.join(', ')}` : head;
  return [{ key: 'settings', tone: toneOf(s.tone), count: s.count, label }];
}

/** A tab's badge: its count, tone and reasons joined with "; "; undefined when the count is 0 or unknown. */
export function tabBadge(n: NavCounts | undefined, s: SectionId): { count: number; tone: Tone; label: string } | undefined {
  const t = tabOf(n, s);
  if (!t || !known(t.count)) return undefined;
  return { count: t.count, tone: toneOf(t.tone), label: reasonsOf(t).join('; ') };
}

/** Every Settings write calls this when it ends: the counts are read again. */
export function invalidateSettingsCounts(qc: QueryClient): Promise<void> {
  return qc.invalidateQueries({ queryKey: NAV_COUNTS_KEY });
}
