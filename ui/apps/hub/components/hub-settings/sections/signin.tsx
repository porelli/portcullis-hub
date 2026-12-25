/**
 * The Sign-in section (Plan 7a fills this file; the contract is in
 * ../sections.tsx). Old mount root: #signin-root.
 */
import type { SectionProps } from '../sections';
import { Soon } from './soon';

export function SigninSection(_props: SectionProps) {
  return (
    <div id="signin-root">
      <Soon id="signin" plan="7a" />
    </div>
  );
}
