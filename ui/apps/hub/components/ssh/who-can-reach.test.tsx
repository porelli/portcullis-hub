/**
 * Plan 6 Task 7: <WhoCanReach target> (was ssh.js showAccess(), a table
 * put above the page): a sheet with <AccessTable>, Open in Access preview
 * and Close.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES, linkHref, stubWide } from '../../test/test-render';
import { json } from '../../../../packages/ui/test/session-fixture';
import { WhoCanReach } from './who-can-reach';
import { ACCESS_ROWS } from './access-table.test-rows';
import { freezeDate, renderSSH, serveSSH } from './test-helpers';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/access',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => {
  freezeDate();
  stubWide(true);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('<WhoCanReach>', () => {
  it('sheet with the table and Open in Access preview', async () => {
    const sent = serveSSH({ 'GET /api/ssh/hosts/web-1/access': () => json({ rows: ACCESS_ROWS }) });
    const go = vi.fn();
    const onClose = vi.fn();
    const { baseElement } = renderSSH(<WhoCanReach target={{ kind: 'hosts', id: 'web-1' }} onClose={onClose} go={go} />);
    const sheet = await screen.findByRole('dialog', { name: 'Who can reach web-1' });
    expect(sheet.hasAttribute('data-ssh-access')).toBe(true);
    expect(sheet.textContent).toContain('Every person, account and grant that reaches it now');
    await waitFor(() => expect(within(sheet).getAllByRole('row')).toHaveLength(6));
    expect(sent.some((s) => s.path === '/api/ssh/hosts/web-1/access')).toBe(true);
    expect(within(sheet).getByText(/the grant's group asks for a method/)).toBeTruthy();

    const link = within(sheet).getByRole('link', { name: 'Open in Access preview' });
    expect(linkHref(link)).toBe('/access/?section=ssh&sub=access&kind=hosts&name=web-1');
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(link);
    expect(go).toHaveBeenCalledWith({ section: 'ssh', sub: 'access', params: { kind: 'hosts', name: 'web-1' } });
    expect(onClose).toHaveBeenCalled();
  });

  it('a host group reads its own route; Close closes; a refusal shows inline', async () => {
    serveSSH({ 'GET /api/ssh/hostgroups/lab/access': () => json({ error: 'ssh: no host group lab' }, 404) });
    const onClose = vi.fn();
    renderSSH(<WhoCanReach target={{ kind: 'hostgroups', id: 'lab' }} onClose={onClose} go={() => {}} />);
    const sheet = await screen.findByRole('dialog', { name: 'Who can reach lab' });
    expect((await within(sheet).findByRole('alert')).textContent).toBe('ssh: no host group lab');
    expect(linkHref(within(sheet).getByRole('link', { name: 'Open in Access preview' }))).toBe(
      '/access/?section=ssh&sub=access&kind=hostgroups&name=lab'
    );
    const closes = within(sheet).getAllByRole('button', { name: 'Close' });
    await userEvent.click(closes[0]!);
    expect(onClose).toHaveBeenCalled();
  });
});
