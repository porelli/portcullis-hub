'use client';

/**
 * The Template sources section (Plan 7g; the contract is in
 * ../sections.tsx). Old mount root: [data-sources-root], holding the
 * Template sources card (../sources/sources-section.tsx).
 */
import type { SectionProps } from '../sections';
import { SourcesSection as SourcesCard } from '../sources/sources-section';

export function SourcesSection(_props: SectionProps) {
  return (
    <div data-sources-root="" className="min-w-0 space-y-4">
      <SourcesCard />
    </div>
  );
}
