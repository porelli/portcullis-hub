/**
 * Plan 6 Task 9: <AccessPreview> (was ssh.js renderAccess()): Who can
 * reach a Host group / Host / Person, Name, Only as root, Show; the URL
 * carries kind, name and root, so Who can reach's Open in Access preview
 * lands filled in and shown.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { json } from '../../../../packages/ui/test/session-fixture';
import { EMPTY_PARAMS, type AccessParams, type AccessTarget } from '../access/slots';
import { AccessPreview } from './access-preview';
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

/** The page's part: go() replaces the parameters the slot gets. */
function Harness({ initial, onGo }: { initial: Partial<AccessParams>; onGo: (t: AccessTarget) => void }) {
  const [params, setParams] = React.useState<AccessParams>({ ...EMPTY_PARAMS, ...initial });
  return (
    <AccessPreview
      params={params}
      go={(t) => {
        onGo(t);
        setParams({ ...EMPTY_PARAMS, ...t.params });
      }}
    />
  );
}

describe('<AccessPreview>', () => {
  it('kind, name and root build the request; the URL carries them', async () => {
    const sent = serveSSH({
      'GET /api/ssh/people/anna/access': () => json({ rows: ACCESS_ROWS.slice(0, 2) }),
      'GET /api/ssh/hostgroups/web/access': () => json({ rows: ACCESS_ROWS }),
    });
    const go = vi.fn();
    const { container } = renderSSH(<Harness initial={{}} onGo={go} />);
    const group = await screen.findByRole('group', { name: 'Who can reach a' });
    const kinds = within(group).getAllByRole('radio') as HTMLInputElement[];
    expect(kinds.map((k) => k.labels?.[0]?.textContent)).toEqual(['Host group', 'Host', 'Person']);
    expect(kinds[0]!.checked).toBe(true);
    expect(screen.getByLabelText('Only as root (or with sudo)')).toBeTruthy();
    // Nothing asked without a name.
    await userEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(go).not.toHaveBeenCalled();
    expect(sent.some((s) => s.path.endsWith('/access'))).toBe(false);

    // The name suggests what the kind names: host groups first, people after.
    const name = screen.getByLabelText('Name') as HTMLInputElement;
    const list = () => Array.from(document.getElementById(name.getAttribute('list')!)!.querySelectorAll('option')).map((o) => o.value);
    await waitFor(() => expect(list()).toEqual(['web', 'db', 'lab']));
    await userEvent.click(within(group).getByLabelText('Host'));
    await waitFor(() => expect(list()).toContain('web-1'));

    await userEvent.click(within(group).getByLabelText('Person'));
    await userEvent.type(name, ' anna ');
    await userEvent.click(screen.getByLabelText('Only as root (or with sudo)'));
    await userEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(go).toHaveBeenLastCalledWith({ section: 'ssh', sub: 'access', params: { kind: 'people', name: 'anna', root: '1' } });
    await waitFor(() => expect(document.querySelectorAll('[data-access-row]')).toHaveLength(2));
    const req = sent.find((s) => s.path === '/api/ssh/people/anna/access')!;
    expect(req.query).toBe('?root=1');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('lands filled in and shown from the URL', async () => {
    const sent = serveSSH({ 'GET /api/ssh/hosts/web-1/access': () => json({ rows: ACCESS_ROWS }) });
    renderSSH(<Harness initial={{ kind: 'hosts', name: 'web-1' }} onGo={() => {}} />);
    await waitFor(() => expect(document.querySelectorAll('[data-access-row]')).toHaveLength(5));
    expect((screen.getByLabelText('Host') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('web-1');
    expect((screen.getByLabelText('Only as root (or with sudo)') as HTMLInputElement).checked).toBe(false);
    expect(sent.find((s) => s.path === '/api/ssh/hosts/web-1/access')!.query).toBe('');
  });

  it('a refusal shows inline', async () => {
    serveSSH({ 'GET /api/ssh/hostgroups/nope/access': () => new Response('no such host group', { status: 404 }) });
    renderSSH(<Harness initial={{ kind: 'hostgroups', name: 'nope' }} onGo={() => {}} />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('no such host group');
  });
});
