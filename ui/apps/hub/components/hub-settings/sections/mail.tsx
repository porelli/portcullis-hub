/**
 * The Mail section (Plan 7d fills this file; the contract is in
 * ../sections.tsx). Old mount root: #mail-settings-root.
 */
import type { SectionProps } from '../sections';
import { Soon } from './soon';

export function MailSection(_props: SectionProps) {
  return (
    <div id="mail-settings-root">
      <Soon id="mail" plan="7d" />
    </div>
  );
}
