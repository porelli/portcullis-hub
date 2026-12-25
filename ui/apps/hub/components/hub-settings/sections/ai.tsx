/**
 * The AI section (Plan 7e fills this file; the contract is in
 * ../sections.tsx). Old mount root: #ai-root.
 */
import type { SectionProps } from '../sections';
import { Soon } from './soon';

export function AiSection(_props: SectionProps) {
  return (
    <div id="ai-root">
      <Soon id="ai" plan="7e" />
    </div>
  );
}
