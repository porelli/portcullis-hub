/**
 * The Storage section (Plan 7c fills this file; the contract is in
 * ../sections.tsx). Old mount root: #folders-root.
 */
import type { SectionProps } from '../sections';
import { Soon } from './soon';

export function StorageSection(_props: SectionProps) {
  return (
    <div id="folders-root">
      <Soon id="storage" plan="7c" />
    </div>
  );
}
