/**
 * The Network section (Plan 7b fills this file; the contract is in
 * ../sections.tsx). Old mount roots, in order: #domains-root,
 * #localnets-root, #vpn-settings-root.
 */
import type { SectionProps } from '../sections';
import { Soon } from './soon';

export function NetworkSection(_props: SectionProps) {
  return (
    <>
      <div id="domains-root">
        <Soon id="network" plan="7b" />
      </div>
      <div id="localnets-root" />
      <div id="vpn-settings-root" />
    </>
  );
}
