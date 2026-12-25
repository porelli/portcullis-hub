/**
 * Plan 7b Task 6: Remove… (was index.html's confirm('Remove ' + name + '?
 * Its records and website certificate (HTTPS) are removed. …') and a
 * toast): the dialog's words, an in_use refusal inside the dialog with
 * Remove off, a warning as the card's inline note, a plain removal's toast.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AXE_RULES, linkHref, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { DomainsCard } from './domains-card';
import { RemoveDomainDialog } from './remove-domain';
import { renderNetwork, serveNetwork, writes } from './test-helpers';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/settings',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const IN_USE = 'Refused: instance nextcloud-team-b uses cloud.team-b.example.org. Move it to another domain first.';

async function openRemove(name: string) {
  await userEvent.click(await screen.findByRole('button', { name: `More actions for ${name}` }));
  const item = await screen.findByRole('menuitem', { name: /Remove…/ });
  expect(item.getAttribute('data-domain-delete')).toBe(name);
  await userEvent.click(item);
  return screen.findByRole('dialog', { name: `Remove ${name}?` });
}

describe('removing a domain', () => {
  it('dialog words; in use refuses in the dialog; a warning becomes a note', async () => {
    const sent = serveNetwork({
      'DELETE /api/domains/team-b.example.org': () =>
        new Response(JSON.stringify({ error: IN_USE }), {
          status: 409,
          headers: {
            'Content-Type': 'application/json',
            'X-Portcullis-Error-Kind': 'in_use',
            'X-Portcullis-Error-By': 'instance:nextcloud-team-b',
          },
        }),
      'DELETE /api/domains/photos.family.net': () =>
        json({ warning: "its certificate couldn't be revoked: acme: 429 rate limited" }),
    });
    const { baseElement, container } = renderNetwork(<DomainsCard />);
    const dlg = await openRemove('team-b.example.org');
    expect(dlg.textContent).toContain('Its records and website certificate (HTTPS) are removed.');
    const cancel = within(dlg).getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(cancel);
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
    const remove = within(dlg).getByRole('button', { name: 'Remove' });
    await userEvent.click(remove);
    // Refused while an instance uses it: in the dialog, its users linked, Remove off.
    const note = await within(dlg).findByRole('alert');
    expect(note.textContent).toContain(IN_USE);
    const link = within(note).getByRole('link');
    expect(link.textContent).toBe('App nextcloud-team-b');
    expect(linkHref(link)).toBe('/apps/instance/?id=nextcloud-team-b');
    expect(remove).toBeDisabled();
    expect(writes(sent)).toHaveLength(1);
    await userEvent.click(remove);
    expect(writes(sent)).toHaveLength(1);
    await userEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // 200 {warning}: the dialog closes; the card says it inline (not a toast), dismissible.
    const d2 = await openRemove('photos.family.net');
    await userEvent.click(within(d2).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const warn = container.querySelector('[data-domain-warning]')!;
    expect(warn.textContent).toContain(
      "Removed photos.family.net, but: its certificate couldn't be revoked: acme: 429 rate limited"
    );
    expect(writes(sent).map((w) => [w.method, w.path])).toEqual([
      ['DELETE', '/api/domains/team-b.example.org'],
      ['DELETE', '/api/domains/photos.family.net'],
    ]);
    await userEvent.click(within(warn as HTMLElement).getByRole('button', { name: 'Dismiss' }));
    expect(container.querySelector('[data-domain-warning]')).toBeNull();
  });

  it('a plain removal toasts and reads the list again', async () => {
    const sent = serveNetwork({ 'DELETE /api/domains/photos.family.net': () => new Response(null, { status: 204 }) });
    renderNetwork(<DomainsCard />);
    const dlg = await openRemove('photos.family.net');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Remove' }));
    await screen.findByText('Removed photos.family.net.');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(sent.filter((s) => s.method === 'GET' && s.path === '/api/domains')).toHaveLength(2));
  });

  it('another refusal stays in the dialog and can be tried again', async () => {
    let n = 0;
    const sent = serveNetwork({
      'DELETE /api/domains/photos.family.net': () =>
        n++ === 0 ? json({ error: 'domains service unreachable' }, 502) : new Response(null, { status: 204 }),
    });
    renderNetwork(<DomainsCard />);
    const dlg = await openRemove('photos.family.net');
    const remove = within(dlg).getByRole('button', { name: 'Remove' });
    await userEvent.click(remove);
    expect((await within(dlg).findByRole('alert')).textContent).toBe('domains service unreachable');
    expect(remove).not.toBeDisabled();
    await userEvent.click(remove);
    await screen.findByText('Removed photos.family.net.');
    expect(writes(sent)).toHaveLength(2);
  });

  it('impersonation disables Remove and sends nothing', async () => {
    const sent = serveNetwork({ 'DELETE /api/domains/photos.family.net': () => new Response(null, { status: 204 }) }, { impersonating: true });
    const onClose = vi.fn();
    renderNetwork(<RemoveDomainDialog name="photos.family.net" onClose={onClose} onWarning={() => {}} />);
    const dlg = await screen.findByRole('dialog', { name: 'Remove photos.family.net?' });
    const remove = within(dlg).getByRole('button', { name: 'Remove' });
    expect(remove).toBeDisabled();
    expect(remove).toHaveAttribute('title', READ_ONLY_REASON);
    expect(dlg.textContent).toContain(READ_ONLY_REASON);
    await userEvent.click(remove);
    expect(writes(sent)).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
  });
});
