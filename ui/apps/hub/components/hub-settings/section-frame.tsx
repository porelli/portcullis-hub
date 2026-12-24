'use client';

/**
 * <SectionFrame id query components?>: a Settings section's tabpanel (the
 * old `<section data-settings-section="<id>" id="settings-<id>">`,
 * web/index.html:1021–1110), labelled by its tab, holding the registry's
 * component for id with the page's query. `components` overrides the
 * registry (tests).
 */
import { SECTION_COMPONENTS, type SectionComponents } from './sections';
import type { SectionId } from '../../lib/hub-settings/sections';

export function SectionFrame({
  id,
  query,
  components = SECTION_COMPONENTS,
}: {
  id: SectionId;
  query: URLSearchParams;
  components?: SectionComponents;
}) {
  const Section = components[id];
  return (
    <section
      data-settings-section={id}
      id={`settings-${id}`}
      role="tabpanel"
      aria-labelledby={`settings-tab-${id}`}
      className="min-w-0"
    >
      <Section query={query} />
    </section>
  );
}
