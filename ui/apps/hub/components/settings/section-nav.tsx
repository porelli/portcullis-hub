'use client';

/**
 * <SectionNav sections>: the Settings tab's small section strip (desktop
 * only, as the mockup draws it: "Deliveries General Shares People
 * Ports"), one same-page link per section card. A same-page hash link:
 * the leave guard lets it through, and the draft stays.
 */
import * as React from 'react';

export interface SectionLink {
  /** The section card's element id. */
  id: string;
  title: string;
}

export function SectionNav({ sections }: { sections: SectionLink[] }) {
  if (sections.length < 2) return null;
  return (
    <nav aria-label="Settings sections" data-ps-nav="" className="hidden flex-wrap gap-x-1 border-b border-border md:flex">
      {sections.map((s) => (
        <a
          key={s.id}
          href={'#' + s.id}
          className="inline-flex items-center px-3 text-sm text-text-muted hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          style={{ minHeight: 'var(--pc-touch)' }}
          onClick={(e) => {
            const el = document.getElementById(s.id);
            if (!el) return;
            // In place: the URL keeps its ?id=&tab= (no hash to restore on a reload).
            e.preventDefault();
            el.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
            el.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
          }}
        >
          {s.title}
        </a>
      ))}
    </nav>
  );
}
