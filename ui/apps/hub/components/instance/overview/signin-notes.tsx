'use client';

/**
 * <SignInNotes html>: manifest.auth.notes_html through <SafeHtml> (the Hub
 * sanitised it; the page never inserts the raw Markdown).
 */
import { SafeHtml } from '@portcullis/ui';
import { Card } from './card';

export function SignInNotes({ html }: { html: string }) {
  return (
    <Card data-overview-card="signin-notes">
      <h2 className="mb-3 text-lg font-semibold">Sign-in notes</h2>
      <div className="text-sm text-text-muted">
        <SafeHtml html={html} />
      </div>
    </Card>
  );
}
