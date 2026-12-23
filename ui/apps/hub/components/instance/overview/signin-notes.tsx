'use client';

/**
 * <SignInNotes t>: the template's sign-in notes card. Only
 * manifest.auth.notes_html (auth.notes rendered and sanitised by the Hub,
 * internal/notes), through <SafeHtml>: the raw notes are never shown as
 * HTML. No notes_html: no card.
 */
import type { CatalogEntry } from '@portcullis/api';
import { SafeHtml } from '@portcullis/ui';
import { OverviewCard } from './card';

export function SignInNotes({ t }: { t: CatalogEntry | undefined }) {
  const html = t && t.manifest.auth && t.manifest.auth.notes_html;
  if (!html) return null;
  return (
    <OverviewCard title="Sign-in notes" data-overview-card="signin-notes">
      <SafeHtml html={html} className="space-y-2 text-sm text-text-muted" />
    </OverviewCard>
  );
}
