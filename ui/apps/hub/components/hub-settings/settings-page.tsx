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
 *   (useSectionStatus; "Loading…" until it sets one), then <SettingsTabs>,
 *   then only the shown section's <SectionFrame>: a hidden section isn't
 *   mounted, and each visit mounts it fresh (key), so its queries refetch.
 * - The section gets the URL's parameters when it is mounted (`query`) and
 *   reads its deep links from them once (useSectionQuery). A link to
 *   /settings/?… while the page is open (next/link keeps it mounted)
 *   shows its section, fresh, when it names another section or carries
 *   parameters; the section's own replace to ?section=<id> moves nothing.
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

interface Visit {
  section: SectionId;
  query: URLSearchParams;
  /** Bumped on each visit: the frame's key. */
  n: number;
  /** The URL named no section the page has: replace it with ?section=signin. */
  replace: boolean;
}

function visitOf(sp: URLSearchParams, n: number): Visit {
  const { section, replace } = sectionOf(sp.get('section'), lastSection());
  return { section, query: new URLSearchParams(sp), n, replace };
}

const hasDeepLink = (sp: URLSearchParams) => [...sp.keys()].some((k) => k !== 'section');

export function SettingsPage({ sections = SECTION_COMPONENTS }: { sections?: SectionComponents }) {
  const sp = useSearchParams();
  const search = sp.toString();
  const [visit, setVisit] = React.useState<Visit>(() => visitOf(sp, 0));
  // The URL wins when it moves under the page (React's derived-state pattern).
  const [seen, setSeen] = React.useState(search);
  if (search !== seen) {
    setSeen(search);
    const next = visitOf(sp, visit.n + 1);
    if (next.section !== visit.section || next.replace || hasDeepLink(sp)) setVisit(next);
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
        <SettingsTabs current={visit.section} onPick={pick} />
        <SectionFrame key={visit.n} id={visit.section} query={visit.query} components={sections} />
      </div>
    </SectionStatusProvider>
  );
}
