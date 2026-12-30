import { describe, it, expect, vi } from 'vitest';
import type { AttentionItem, NavCounts, SettingsAttention, SettingsTabAttention } from '@portcullis/api';
import type { QueryClient } from '@tanstack/react-query';
import { invalidateSettingsCounts, settingsItems, settingsNavBadges, tabBadge } from '../lib/hub-settings/attention';
import { SECTIONS } from '../lib/hub-settings/sections';

const none: SettingsTabAttention = { count: 0, tone: '', reasons: [], items: [] };

const item = (key: string): AttentionItem => ({ key, tone: 'warn', title: key, action: 'a', href: '', link: '', at: null });

/** A tab as the Hub sends it: as many items as its count (unless given). */
type TabIn = Omit<SettingsTabAttention, 'items'> & { items?: AttentionItem[] };
const withItems = (id: string, t: TabIn): SettingsTabAttention => ({
  ...t,
  items: t.items ?? Array.from({ length: t.count }, (_, i) => item(`${id}:${i}`)),
});

function settings(tabs: Partial<Record<keyof SettingsAttention['tabs'], TabIn>>): SettingsAttention {
  const all = Object.fromEntries(
    SECTIONS.map(([id]) => [id, tabs[id] ? withItems(id, tabs[id]!) : none])
  ) as SettingsAttention['tabs'];
  const list = Object.values(all);
  const count = list.reduce((s, t) => s + t.count, 0);
  const tone = list.some((t) => t.tone === 'danger') ? 'danger' : count > 0 ? 'warn' : '';
  return { tabs: all, count, tone };
}

const counts = (s: SettingsAttention | null): NavCounts => ({ backups: null, doctor: null, settings: s });

/** The one sidebar badge (throws when there is none). */
function only(n: NavCounts) {
  const b = settingsNavBadges(n);
  if (!b || b.length !== 1) throw new Error('want one settings badge');
  return b[0]!;
}

// The mockup's two reasons.
const MOCKUP = settings({
  network: { count: 1, tone: 'warn', reasons: ['1 domain needs attention'] },
  mail: { count: 1, tone: 'warn', reasons: ['a void of the mail passwords is owed'] },
});

describe('hub settings attention', () => {
  it('sidebar sum and label', () => {
    expect(settingsNavBadges(counts(MOCKUP))).toEqual([
      {
        key: 'settings',
        tone: 'warn',
        count: 2,
        label: '2 settings need attention: 1 domain needs attention, a void of the mail passwords is owed',
      },
    ]);
    const one = settings({ storage: { count: 1, tone: 'warn', reasons: ['1 folder needs attention'] } });
    expect(only(counts(one)).label).toBe('1 setting needs attention: 1 folder needs attention');

    // A tab's own badge: its count, tone and reasons joined with "; ".
    const two = settings({ signin: { count: 2, tone: 'warn', reasons: ['a', 'b'] } });
    expect(tabBadge(counts(two), 'signin')).toEqual({ count: 2, tone: 'warn', label: 'a; b' });
    expect(tabBadge(counts(MOCKUP), 'network')).toEqual({ count: 1, tone: 'warn', label: '1 domain needs attention' });
  });

  it('reasons follow the tabs order', () => {
    // Inserted out of order: the label still follows SECTIONS.
    const s = settings({
      sources: { count: 1, tone: 'warn', reasons: ['z'] },
      signin: { count: 1, tone: 'warn', reasons: ['a'] },
    });
    const reversed = Object.fromEntries(Object.entries(s.tabs).reverse()) as SettingsAttention['tabs'];
    expect(Object.keys(reversed)[0]).toBe('sources');
    expect(only(counts({ ...s, tabs: reversed })).label).toBe('2 settings need attention: a, z');
  });

  it('danger wins', () => {
    const s = settings({
      network: { count: 1, tone: 'warn', reasons: ['1 domain needs attention'] },
      servers: { count: 1, tone: 'danger', reasons: ['1 server offline'] },
    });
    const b = only(counts(s));
    expect(b.tone).toBe('danger');
    expect(b.count).toBe(2);
    expect(b.label).toBe('2 settings need attention: 1 domain needs attention, 1 server offline');
    expect(tabBadge(counts(s), 'servers')!.tone).toBe('danger');
    expect(tabBadge(counts(s), 'network')!.tone).toBe('warn');
  });

  it('an unknown or empty tone with a count is warn, never hidden', () => {
    const s = settings({ ai: { count: 1, tone: 'weird' as never, reasons: ['r'] } });
    expect(tabBadge(counts(s), 'ai')).toEqual({ count: 1, tone: 'warn', label: 'r' });
    expect(only(counts({ ...s, tone: 'weird' as never })).tone).toBe('warn');
    const e = settings({ ssh: { count: 1, tone: '', reasons: ['r'] } });
    expect(tabBadge(counts(e), 'ssh')!.tone).toBe('warn');
    expect(only(counts({ ...e, tone: '' })).tone).toBe('warn');
  });

  it('no badge for null or 0', () => {
    // Review Focus 2: settings null (a read error, or a caller who can't read it), or every count 0.
    expect(settingsNavBadges(undefined)).toBeUndefined();
    expect(settingsNavBadges(counts(null))).toBeUndefined();
    expect(settingsNavBadges(counts(settings({})))).toBeUndefined();
    expect(settingsNavBadges({ backups: null, doctor: null } as unknown as NavCounts)).toBeUndefined();
    for (const [id] of SECTIONS) {
      expect(tabBadge(undefined, id)).toBeUndefined();
      expect(tabBadge(counts(null), id)).toBeUndefined();
      expect(tabBadge(counts(settings({})), id)).toBeUndefined();
    }
    // A tab missing from the answer is unknown: no badge.
    const partial = { tabs: {}, count: 0, tone: '' } as unknown as SettingsAttention;
    expect(tabBadge(counts(partial), 'mail')).toBeUndefined();
    // A non-numeric count is unknown too.
    const bad = settings({ mail: { count: NaN, tone: 'warn', reasons: [] } });
    expect(tabBadge(counts(bad), 'mail')).toBeUndefined();
    // A count with no item the page could list is never a badge (the badge counts the page's items).
    const listless = settings({ mail: { count: 1, tone: 'warn', reasons: ['r'], items: [] } });
    expect(tabBadge(counts(listless), 'mail')).toBeUndefined();
    expect(settingsNavBadges(counts(listless))).toBeUndefined();
  });

  it('settingsItems: every tab\'s items in SECTIONS order, with the tab', () => {
    const s = settings({ sources: { count: 1, tone: 'danger', reasons: ['z'] }, mail: { count: 2, tone: 'warn', reasons: ['m'] } });
    expect(settingsItems(counts(s)).map((x) => [x.tab, x.label, x.item.key])).toEqual([
      ['mail', 'Mail', 'mail:0'],
      ['mail', 'Mail', 'mail:1'],
      ['sources', 'Template sources', 'sources:0'],
    ]);
    expect(only(counts(s)).count).toBe(settingsItems(counts(s)).length);
    expect(settingsItems(undefined)).toEqual([]);
  });

  it('invalidates the nav counts', async () => {
    const invalidateQueries = vi.fn(async () => {});
    await invalidateSettingsCounts({ invalidateQueries } as unknown as QueryClient);
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['nav-counts'] });
  });
});
