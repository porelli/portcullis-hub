/**
 * Plan 7a: the Sign-in section in the old root #signin-root: the jump
 * links to its five cards, the last change's notes (data-signin-notes)
 * and the FIDO list's warning (data-signin-mds, ending "Doctor →"), the
 * status line, and the cards, each loading and failing on its own (a
 * failed GET /api/signin shows its words with Try again; the impersonation
 * card's own read is pinned with that card in Task 6).
 */
import * as React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { ApiError, type ImpersonationsView } from '@portcullis/api';
import { ConfirmProvider, Toaster } from '@portcullis/ui';
import { SectionStatusLine, SectionStatusProvider } from '../section-status';
import { SigninSection } from './signin';
import { NOTES_KEY, setSignInNotes } from '../../../lib/hub-settings/signin/queries';
import { setSignInErr } from '../../../lib/hub-settings/signin/errs';
import { refusalOf } from '../../../lib/hub-settings/refusal';
import { AXE_RULES, linkHref, stubWide } from '../../../test/test-render';
import { signinView } from '../../../test/fixtures/signin';
import { json, makeSession, mockApi, newQueryClient, renderWithSession, type Route } from '../../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const IMP: ImpersonationsView = { allowed: true, max_minutes: 30, running: [], recent: [] };

const MDS =
  'The passkey models list (FIDO MDS) is 9 days old: new device-bound passkey models sign in as synced until it refreshes.';

/** The section; notes are written once it has mounted (as a change during the visit would). */
function mount(signin: Route, notes: string[] = [], routes: Record<string, Route> = {}) {
  stubWide(true);
  mockApi({
    'GET /api/session': () => json(makeSession()),
    'GET /api/signin': signin,
    'GET /api/impersonations': () => json(IMP),
    'GET /api/nav-counts': () => json({}),
    ...routes,
  });
  const client = newQueryClient();
  const out = renderWithSession(
    <ConfirmProvider>
      <SectionStatusProvider>
        <SectionStatusLine />
        <SigninSection query={new URLSearchParams()} />
      </SectionStatusProvider>
      <Toaster />
    </ConfirmProvider>,
    client
  );
  if (!notes.length) return out;
  // Once the section is there (it clears the notes when it mounts).
  void waitFor(() => expect(out.container.querySelector('[data-signin-notes]')).not.toBeNull()).then(() =>
    act(() => setSignInNotes(client, notes))
  );
  return out;
}

const JUMPS = [
  ['Methods', '#methods'],
  ['Limits', '#si-limits'],
  ['Templates', '#templates'],
  ['Core pages', '#core-pages'],
  ['Signing in as someone else', '#impersonation'],
];

describe('<SigninSection>', () => {
  it('renders in #signin-root with jump links, notes and the FIDO warning; each card fails on its own', async () => {
    const notes = ['Strong now needs a YubiKey: 2 people must add one.', 'Restarting to apply the change: jellyfin, mealie'];
    const { container } = mount(() => json(signinView({ mds_warning: MDS })), notes);

    await waitFor(() => expect(container.querySelector('#signin-root')).not.toBeNull());
    expect([...container.querySelectorAll('[id$="-root"]')].map((e) => e.id)).toEqual(['signin-root']);
    const root = container.querySelector('#signin-root') as HTMLElement;
    expect(within(root).getByRole('heading', { level: 2, name: 'Sign-in' })).toBeTruthy();

    const nav = within(root).getByRole('navigation', { name: 'On this page' });
    expect(within(nav).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual(JUMPS);

    // The notes: each its own amber note, as text.
    const box = root.querySelector('[data-signin-notes]')!;
    await waitFor(() => expect([...box.children].map((n) => n.textContent)).toEqual(notes));

    // The FIDO warning, ending in the Doctor link.
    const mds = await waitFor(() => {
      const el = root.querySelector('[data-signin-mds]');
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    expect(mds.textContent).toBe(MDS + ' Doctor →');
    expect(linkHref(within(mds).getByRole('link', { name: 'Doctor →' }))).toBe('/doctor/');

    // The cards, in order, and the status line.
    expect(await within(root).findByRole('region', { name: 'Sign-in methods' })).toBeTruthy();
    await within(root).findByRole('region', { name: 'Signing in as someone else' });
    expect([...root.querySelectorAll('section[id]')].map((s) => s.id)).toEqual([
      'methods',
      'si-limits',
      'templates',
      'core-pages',
      'impersonation',
    ]);
    // Each jump link has its card.
    for (const [, href] of JUMPS) expect(root.querySelector(href!)).not.toBeNull();
    await waitFor(() =>
      expect(container.querySelector('[data-settings-status]')!.textContent).toBe(
        '7 methods, 6 on · 1 template, the default is Strong (4.0 / 5)'
      )
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // A failed read: its words with Try again; the jump links and notes stay.
    let fail = true;
    const second = mount(() => (fail ? json({ error: 'boom' }, 500) : json(signinView())), ['Limits saved.']);
    const root2 = await waitFor(() => {
      const el = second.container.querySelector('#signin-root');
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    const alert = await within(root2).findByRole('alert');
    expect(alert.textContent).toBe("Settings → Sign-in couldn't be loaded: 500 boom.Try again");
    expect(within(root2).getByRole('navigation', { name: 'On this page' })).toBeTruthy();
    await waitFor(() => expect(root2.querySelector('[data-signin-notes]')!.textContent).toBe('Limits saved.'));
    expect(root2.querySelector('[data-signin-mds]')).toBeNull();
    // The impersonation card still loads on its own.
    const imp2 = await within(root2).findByRole('region', { name: 'Signing in as someone else' });
    await waitFor(() => expect(imp2.querySelector('[data-signin-imp-none]')).not.toBeNull());
    expect(within(imp2).getByRole('switch', { name: 'Let administrators sign in as another person' })).toBeTruthy();
    expect(within(imp2).queryByRole('alert')).toBeNull();
    expect(second.container.querySelector('[data-settings-status]')!.textContent).toBe('Loading…');
    expect((await axe(second.container, AXE_RULES)).violations).toEqual([]);

    fail = false;
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await within(root2).findByRole('region', { name: 'Sign-in methods' })).toBeTruthy();
    expect(within(root2).queryByRole('alert')).toBeNull();
    cleanup();

    // And the other way: a failed GET /api/impersonations shows in its card
    // only; the four other cards load.
    const third = mount(() => json(signinView()), [], { 'GET /api/impersonations': () => json({ error: 'bad gateway' }, 502) });
    const root3 = await waitFor(() => {
      const el = third.container.querySelector('#signin-root');
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    expect(await within(root3).findByRole('region', { name: 'Sign-in methods' })).toBeTruthy();
    const imp3 = within(root3).getByRole('region', { name: 'Signing in as someone else' });
    const impAlert = await within(imp3).findByRole('alert');
    expect(impAlert.textContent).toBe("Couldn't load it: 502 bad gateway. The switch stays as it was.Try again");
    expect(root3.querySelector('[data-signin-load-error]')).toBeNull();
    expect(within(root3).getAllByRole('alert')).toEqual([impAlert]);
    await waitFor(() =>
      expect(third.container.querySelector('[data-settings-status]')!.textContent).toBe(
        '7 methods, 6 on · 1 template, the default is Strong (4.0 / 5)'
      )
    );
  });

  it("a fresh visit starts without the last visit's notes and refusals", async () => {
    stubWide(true);
    mockApi({
      'GET /api/session': () => json(makeSession()),
      'GET /api/signin': () => json(signinView()),
      'GET /api/impersonations': () => json(IMP),
      'GET /api/nav-counts': () => json({}),
    });
    const client = newQueryClient();
    // Left by an earlier visit (the cache outlives the section).
    setSignInNotes(client, ['Restarting to apply the change: jellyfin']);
    setSignInErr(client, 'default', refusalOf(new ApiError('no sign-in template nope', 404)));
    const { container } = renderWithSession(<SigninSection query={new URLSearchParams()} />, client);
    await screen.findByRole('region', { name: 'Sign-in methods' });
    expect(container.querySelector('[data-signin-notes]')!.children).toHaveLength(0);
    expect(container.textContent).not.toContain('Restarting to apply the change');
    expect(container.querySelector('[data-signin-err]')).toBeNull();
    expect(client.getQueryData(NOTES_KEY)).toEqual([]);
  });

  it('no notes and no FIDO warning: neither shows', async () => {
    const { container } = mount(() => json(signinView()));
    await screen.findByRole('region', { name: 'Sign-in methods' });
    expect(container.querySelector('[data-signin-notes]')!.children).toHaveLength(0);
    expect(container.querySelector('[data-signin-mds]')).toBeNull();
  });

  it('Edit… and New template… open the editor sheet; Cancel closes it', async () => {
    const preview = {
      sentence: 'A YubiKey (touch or certificate).',
      score: { tenths: 40, reason: '' },
      affected: [],
      unusable: [],
      groups: [],
      code_only: [],
    };
    mount(() => json(signinView()), [], { 'POST /api/signin/templates/preview': () => json(preview) });
    await screen.findByRole('region', { name: /Templates/ });
    expect(document.querySelector('[data-signin-editor]')).toBeNull();

    fireEvent.click(document.querySelector('[data-signin-action="edit"][data-id="strong"]')!);
    expect(await screen.findByRole('heading', { name: 'Edit template: Strong' })).toBeTruthy();
    expect((document.querySelector('[data-signin-ed]') as HTMLElement).dataset.id).toBe('strong');
    fireEvent.click(document.querySelector('[data-signin-action="cancel"]')!);
    await waitFor(() => expect(document.querySelector('[data-signin-editor]')).toBeNull());

    fireEvent.click(document.querySelector('[data-signin-action="new"]')!);
    expect(await screen.findByRole('heading', { name: 'New template' })).toBeTruthy();
    expect((document.querySelector('[data-signin-ed]') as HTMLElement).dataset.new).toBe('1');
    fireEvent.click(document.querySelector('[data-signin-action="cancel"]')!);
    await waitFor(() => expect(document.querySelector('[data-signin-editor]')).toBeNull());
  });

  it('the edited template gone from a re-read: the sheet stays open on it, the draft kept', async () => {
    const preview = {
      sentence: 'A YubiKey (touch or certificate).',
      score: { tenths: 40, reason: '' },
      affected: [],
      unusable: [],
      groups: [],
      code_only: [],
    };
    let gone = false;
    const { client } = mount(() => json(gone ? signinView({ templates: [] }) : signinView()), [], {
      'POST /api/signin/templates/preview': () => json(preview),
    });
    await screen.findByRole('region', { name: /Templates/ });
    fireEvent.click(document.querySelector('[data-signin-action="edit"][data-id="strong"]')!);
    expect(await screen.findByRole('heading', { name: 'Edit template: Strong' })).toBeTruthy();
    const name = document.querySelector('[data-signin-field="name"]') as HTMLInputElement;
    fireEvent.change(name, { target: { value: 'Strong plus' } });

    // Deleted elsewhere: the next read has no such template.
    gone = true;
    await client.invalidateQueries({ queryKey: ['signin'], exact: true });
    await waitFor(() => expect(document.querySelector('[data-signin-template-row="strong"]')).toBeNull());
    expect(screen.getByRole('heading', { name: 'Edit template: Strong' })).toBeTruthy();
    expect((document.querySelector('[data-signin-ed]') as HTMLElement).dataset.id).toBe('strong');
    expect((document.querySelector('[data-signin-field="name"]') as HTMLInputElement).value).toBe('Strong plus');
  });
});
