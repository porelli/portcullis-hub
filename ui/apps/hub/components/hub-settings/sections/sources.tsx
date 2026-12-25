/**
 * The Sources section (Plan 7g fills this file; the contract is in
 * ../sections.tsx). Old mount root: [data-sources-root].
 */
import type { SectionProps } from '../sections';
import { Soon } from './soon';

export function SourcesSection(_props: SectionProps) {
  return (
    <div data-sources-root="">
      <Soon id="sources" plan="7g" />
    </div>
  );
}
