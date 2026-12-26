'use client';

/**
 * The Mail section (Plan 7d; the contract is in ../sections.tsx). Old
 * mount root: #mail-settings-root, holding <MailSectionBody>
 * (../mail/mail-section.tsx): the heading, the jump links and the five
 * cards, and the section's status line.
 */
import type { SectionProps } from '../sections';
import { MailSectionBody } from '../mail/mail-section';

export function MailSection(_props: SectionProps) {
  return (
    <div id="mail-settings-root" className="min-w-0 space-y-4">
      <MailSectionBody />
    </div>
  );
}
