import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, cleanup, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { CatalogEntry } from '@portcullis/api';
import { SignInNotes } from './signin-notes';
import { AXE_RULES } from '../../../test/test-render';
import { renderPage, servePage } from '../../../test/instance-render';
import { FAMILY_NOTES_HTML, pageCatalog } from '../../../test/fixtures/instance';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const withNotes = (html: string | undefined, notes = 'raw **Markdown** <img src=x onerror=alert(1)>'): CatalogEntry => {
  const t = pageCatalog['nextcloud']!;
  return { ...t, manifest: { ...t.manifest, auth: { ...t.manifest.auth, notes, notes_html: html } } };
};

describe('<SignInNotes>', () => {
  // TestHubOverviewNotesSanitised: only the Hub's sanitised notes_html, never the raw notes as HTML.
  it('sign-in notes are sanitised', async () => {
    servePage();
    const { container } = renderPage(<SignInNotes t={withNotes('<p>x<img onerror=1></p><script>alert(1)</script>')} />);
    const card = await screen.findByRole('region', { name: 'Sign-in notes' });
    expect(card.querySelector('img')).toBeNull();
    expect(card.querySelector('script')).toBeNull();
    expect(card.querySelector('[onerror]')).toBeNull();
    expect(within(card).getByText('x').tagName).toBe('P');
    // The raw Markdown is never shown.
    expect(card).not.toHaveTextContent('Markdown');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // The mockup's notes, as the Hub rendered them.
    renderPage(<SignInNotes t={withNotes(FAMILY_NOTES_HTML)} />);
    expect(await screen.findByRole('region', { name: 'Sign-in notes' })).toHaveTextContent(
      'People sign in with Portcullis (OpenID Connect). Desktop and phone clients use app passwords, created in Nextcloud under Personal settings → Security.'
    );
    cleanup();

    // No notes_html (even with raw notes): no card at all.
    for (const t of [withNotes(undefined), undefined]) {
      const { container: c } = renderPage(
        <>
          <span>rendered</span>
          <SignInNotes t={t} />
        </>
      );
      await screen.findByText('rendered');
      expect(c.querySelector('[data-overview-card]')).toBeNull();
      cleanup();
    }
  });
});
