'use client';

/**
 * <SettingsPage>: /settings/ (the old #tab-settings, web/index.html:1009,
 * web/settingsnav.js; Plan 7 mockups' set_head + tabs).
 *
 * - ?section= through sectionOf(q, lastSection()): a known id is itself;
 *   none is the section shown last in this page load (else Sign-in), the
 *   URL left alone; anything else (an old "updates", garbage) is Sign-in,
 *   the URL replaced with ?section=signin (history.replaceState, never a
 *   push). The shown section is remembered (rememberSection).
 * - The header: "Settings" and the section's status line
 *   (useSectionStatus; "Loading…" until it sets one), then what the
 *   badges count (<SettingsAttention>: every tab's items, each named by
 *   its tab, with what to do), then <SettingsTabs>,
 *   then only the shown section's <SectionFrame>: a hidden section isn't
 *   mounted, and each visit mounts it fresh (key), so its queries refetch.
 * - The section gets the URL's parameters when it is mounted (`query`) and
 *   reads its deep links from them once (useSectionQuery). A link to
 *   /settings/?… while the page is open (next/link keeps it mounted)
 *   shows its section fresh (the sidebar's /settings/ after a guarded
 *   Leave too: the draft left is gone); the shown section's own URL
 *   (?section=<id>: its replace, a pick) moves nothing.
 * - The leave guard: hub-shell mounts 3b's LeaveGuardProvider around every
 *   page, so the page mounts none (a second one would double the click and
 *   popstate guards). The tabs ask it before a switch; the sidebar, links
 *   and Back are its own.
 * - `sections` overrides the registry (tests).
 */
import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import { lastSection, rememberSection, sectionHref, sectionOf, type SectionId } from '../../lib/hub-settings/sections';
import { SectionFrame } from './section-frame';
import { SectionStatusLine, SectionStatusProvider } from './section-status';
import { SECTION_COMPONENTS, type SectionComponents } from './sections';
import { SettingsTabs } from './settings-tabs';
import { settingsItems } from '../../lib/hub-settings/attention';
import { useNavCountsOnPage } from '../../lib/nav/queries';
import { AttentionList } from '../shell/attention-list';

interface Visit {
  section: SectionId;
  query: URLSearchParams;
  /** Bumped on each visit: the frame's key. */
  n: number;
  /** The URL named no section the page has: replace it with ?section=signin. */
  replace: boolean;
}

/** last: the section shown last in this page load (none: Sign-in). */
function visitOf(sp: URLSearchParams, n: number, last: SectionId | null): Visit {
  const { section, replace } = sectionOf(sp.get('section'), last);
  return { section, query: new URLSearchParams(sp), n, replace };
}

/** The URL a shown section leaves behind (its own replace, a pick, the page's ?section=signin). */
const ownSearch = (s: SectionId) => new URLSearchParams({ section: s }).toString();

/**
 * What the sidebar's Settings badge and the tabs' badges count, one row
 * each, named by its tab (the same read): its link goes where it is done
 * (another tab, an app's Mail tab), none when that is the tab shown.
 */
function SettingsAttention({ current }: { current: SectionId }) {
  const rows = settingsItems(useNavCountsOnPage().data);
  // The Hub's keys start with their rule's name: unique across the tabs.
  const tabOf = new Map(rows.map((r) => [r.item.key, r.label]));
  const here = sectionHref(current);
  return (
    <AttentionList
      area="settings"
      items={rows.map((r) => r.item)}
      context={(it) => tabOf.get(it.key)}
      hrefOf={(it) => (it.href && it.href !== here ? it.href : null)}
    />
  );
}

export function SettingsPage({ sections = SECTION_COMPONENTS }: { sections?: SectionComponents }) {
  const sp = useSearchParams();
  const search = sp.toString();
  // lastSection() is read once, for the first visit; later visits fall
  // back to the shown section (the last one shown, by definition), so
  // render never reads the module's state again.
  const [visit, setVisit] = React.useState<Visit>(() => visitOf(sp, 0, lastSection()));
  // The URL wins when it moves under the page (React's derived-state
  // pattern). The shown section's own URL (?section=<id>, left by its
  // replace, a pick or the page's) moves nothing; any other URL is a
  // navigation (a link, the sidebar's /settings/ after a guarded Leave,
  // Back) and is a fresh visit, so a draft the admin chose to leave is gone.
  const [seen, setSeen] = React.useState(search);
  if (search !== seen) {
    setSeen(search);
    if (search !== ownSearch(visit.section)) setVisit(visitOf(sp, visit.n + 1, visit.section));
  }

  React.useEffect(() => {
    rememberSection(visit.section);
    if (visit.replace) window.history.replaceState(window.history.state, '', sectionHref(visit.section));
  }, [visit]);

  const pick = React.useCallback((id: SectionId) => {
    // SettingsTabs has replaced the URL with sectionHref(id).
    setVisit((v) => ({ section: id, query: new URLSearchParams({ section: id }), n: v.n + 1, replace: false }));
  }, []);

  return (
    <SectionStatusProvider>
      <div className="min-w-0 space-y-4 p-4 md:p-6">
        <header className="min-w-0 space-y-1">
          <h1 className="text-xl font-semibold">Settings</h1>
          <SectionStatusLine />
        </header>
        <SettingsAttention current={visit.section} />
        <SettingsTabs current={visit.section} onPick={pick} />
        <SectionFrame key={visit.n} id={visit.section} query={visit.query} components={sections} />
      </div>
    </SectionStatusProvider>
  );
}
