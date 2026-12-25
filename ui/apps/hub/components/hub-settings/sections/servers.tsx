/**
 * The Servers section (Plan 7f fills this file; the contract is in
 * ../sections.tsx). Old mount root: #servers-root.
 */
import type { SectionProps } from '../sections';
import { Soon } from './soon';

export function ServersSection(_props: SectionProps) {
  return (
    <div id="servers-root">
      <Soon id="servers" plan="7f" />
    </div>
  );
}
