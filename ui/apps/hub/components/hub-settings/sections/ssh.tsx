'use client';

/**
 * The SSH section (Plan 7g; the contract is in ../sections.tsx). Old mount
 * root: #ssh-settings-root, holding the SSH card (../ssh/ssh-section.tsx).
 */
import type { SectionProps } from '../sections';
import { SSHSection } from '../ssh/ssh-section';

export function SshSection(_props: SectionProps) {
  return (
    <div id="ssh-settings-root" className="min-w-0 space-y-4">
      <SSHSection />
    </div>
  );
}
