/**
 * Plan 6 Task 7: <HostMenu host> (the ⋯ of a host row): New enrolment
 * code… starts the fresh sign-in inside the menu item's onSelect, then
 * POSTs /code and shows <CodeDialog>; the code is never cached.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { cancelFreshAuth } from '@portcullis/ui';
import { AXE_RULES, linkHref, stubWide } from '../../test/test-render';
import { json } from '../../../../packages/ui/test/session-fixture';
import { HostMenu } from './host-menu';
import { fakePopup, mockHosts, renderSSH, serveSSH, writes } from './test-helpers';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/access',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

const CODE = 'pcenr1.web-2.8f3kQ2vR7wXbN1mZ4tY6uP0sLd9hJc5aE2iGo7Ue.k3V';

beforeEach(() => stubWide(true));
afterEach(() => {
  cancelFreshAuth();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const host = (id: string) => mockHosts().find((h) => h.id === id)!;

describe('<HostMenu>', () => {
  it('new code: fresh in onSelect, then the dialog', async () => {
    const { open, answer } = fakePopup();
    const sent = serveSSH({ 'POST /api/ssh/hosts/web-2/code': () => json({ id: 'web-2', code: CODE }) });
    const { baseElement, client } = renderSSH(<HostMenu host={host('web-2')} go={() => {}} />);
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for web-2' }));
    const item = await screen.findByRole('menuitem', { name: 'New enrolment code…' });
    // Always fresh: the item carries the lock icon.
    expect(item.querySelector('svg.lucide-lock[aria-hidden="true"]')).not.toBeNull();
    fireEvent.click(item);
    // Read synchronously, right after the select handler returned.
    expect(open).toHaveBeenCalledTimes(1);
    expect(writes(sent)).toEqual([]);
    await answer('proof-1');
    const area = await waitFor(() => {
      const a = document.querySelector<HTMLTextAreaElement>('textarea[data-ssh-code]');
      if (!a) throw new Error('no code');
      return a;
    });
    expect(area.value).toBe(CODE);
    const w = writes(sent);
    expect(w).toHaveLength(1);
    expect(w[0]!.path).toBe('/api/ssh/hosts/web-2/code');
    expect(w[0]!.body).toMatchObject({ code: 'proof-1' });
    expect(w[0]!.body).toHaveProperty('code_verifier');
    expect(w[0]!.body).toHaveProperty('nonce');
    // Nothing cached holds the code (Review Focus 2).
    const cached = JSON.stringify([
      client.getQueryCache().getAll().map((q) => q.state.data),
      client.getMutationCache().getAll().map((m) => m.state.data),
    ]);
    expect(cached).not.toContain(CODE);
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);

    await userEvent.click(within(document.querySelector<HTMLElement>('[data-ssh-code-box]')!).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(document.querySelector('[data-ssh-code-box]')).toBeNull());
    expect(document.documentElement.outerHTML).not.toContain(CODE);
  });

  it('a refused code shows inline; a cancelled sign-in shows nothing', async () => {
    const { answer } = fakePopup();
    serveSSH({ 'POST /api/ssh/hosts/web-2/code': () => json({ error: 'ssh: web-2 is removed' }, 409) });
    renderSSH(<HostMenu host={host('web-2')} go={() => {}} />);
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for web-2' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'New enrolment code…' }));
    await answer();
    expect((await screen.findByRole('alert')).textContent).toBe('ssh: web-2 is removed');

    await userEvent.click(screen.getByRole('button', { name: 'More actions for web-2' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'New enrolment code…' }));
    cancelFreshAuth();
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('items follow the host', async () => {
    serveSSH();
    const go = vi.fn();
    renderSSH(<HostMenu host={host('web-2')} go={go} />);
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for web-2' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual([
      'New enrolment code…',
      'Remove an account…',
      "Certificates for this host's groups",
      'Remove host…',
    ]);
    const certs = within(menu).getByRole('menuitem', { name: "Certificates for this host's groups" });
    expect(linkHref(certs)).toBe('/access/?section=ssh&sub=certs&host_groups=web');
    await userEvent.click(certs);
    expect(go).toHaveBeenCalledWith({ section: 'ssh', sub: 'certs', params: { host_groups: 'web' } });
    cleanup();

    serveSSH();
    renderSSH(<HostMenu host={host('nas')} go={() => {}} />);
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for nas' }));
    expect(within(await screen.findByRole('menu')).getAllByRole('menuitem').map((m) => m.textContent)).toEqual([
      'Remove host…',
    ]);
  });
});
