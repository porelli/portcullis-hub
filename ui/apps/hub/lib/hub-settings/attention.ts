/**
 * The Settings attention (GET /api/nav-counts' settings, contract §11.7):
 * the sidebar's Settings badge, each tab's own and the list the Settings
 * page shows (settingsItems). Every count is a number of items, the very
 * items the page lists, so a badge can't count what the page doesn't
 * show. No badge when the counts are null (a read error, or a caller who
 * can't read them) or 0: nothing ever reads "0", and a failed read never
 * blocks the page.
 */
import type { QueryClient } from '@tanstack/react-query';
import type { AttentionItem, NavCounts, SettingsTabAttention } from '@portcullis/api';
import type { NavBadge } from '@portcullis/ui';
import { NAV_COUNTS_KEY } from '../nav/queries';
import { SECTIONS, type SectionId } from './sections';

type Tone = 'warn' | 'danger';

/** danger stays danger; anything else with a count (warn, '', an unknown tone) is warn: a nonzero count is never hidden. */
const toneOf = (t: unknown): Tone => (t === 'danger' ? 'danger' : 'warn');

const itemsOf = (t: SettingsTabAttention | undefined): AttentionItem[] => (Array.isArray(t?.items) ? t.items : []);

function tabOf(n: NavCounts | undefined, s: SectionId): SettingsTabAttention | undefined {
  const tabs = n?.settings?.tabs;
  if (!tabs || !Object.prototype.hasOwnProperty.call(tabs, s)) return undefined;
  return tabs[s];
}

const reasonsOf = (t: SettingsTabAttention | undefined): string[] =>
  Array.isArray(t?.reasons) ? t.reasons.filter((r): r is string => typeof r === 'string') : [];

/** Every tab's items in SECTIONS order, each with its tab: what the Settings page lists. */
export function settingsItems(n: NavCounts | undefined): { tab: SectionId; label: string; item: AttentionItem }[] {
  return SECTIONS.flatMap(([id, label]) => itemsOf(tabOf(n, id)).map((item) => ({ tab: id, label, item })));
}

/**
 * The sidebar's Settings badge: [{key:'settings', tone, count, label}],
 * count = every tab's items, label "<n> setting(s) need attention: <every
 * tab's reasons, in SECTIONS order, joined with ', '>"; undefined when
 * the counts are null or nothing is listed.
 */
export function settingsNavBadges(n?: NavCounts): NavBadge[] | undefined {
  const s = n?.settings;
  const count = settingsItems(n).length;
  if (!s || count === 0) return undefined;
  const reasons = SECTIONS.flatMap(([id]) => reasonsOf(tabOf(n, id)));
  const head = count === 1 ? '1 setting needs attention' : `${count} settings need attention`;
  const label = reasons.length ? `${head}: ${reasons.join(', ')}` : head;
  return [{ key: 'settings', tone: toneOf(s.tone), count, label }];
}

/** A tab's badge: its items' count, tone and reasons joined with "; "; undefined when it lists none. */
export function tabBadge(n: NavCounts | undefined, s: SectionId): { count: number; tone: Tone; label: string } | undefined {
  const t = tabOf(n, s);
  const count = itemsOf(t).length;
  if (!t || count === 0) return undefined;
  return { count, tone: toneOf(t.tone), label: reasonsOf(t).join('; ') };
}

/** Every Settings write calls this when it ends: the counts are read again. */
export function invalidateSettingsCounts(qc: QueryClient): Promise<void> {
  return qc.invalidateQueries({ queryKey: NAV_COUNTS_KEY });
}
