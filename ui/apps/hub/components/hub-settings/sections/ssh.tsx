/**
 * The SSH section (Plan 7g fills this file; the contract is in
 * ../sections.tsx). Old mount root: #ssh-settings-root.
 */
import type { SectionProps } from '../sections';
import { Soon } from './soon';

export function SshSection(_props: SectionProps) {
  return (
    <div id="ssh-settings-root">
      <Soon id="ssh" plan="7g" />
    </div>
  );
}
