import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { UserSweepAlert } from './user-sweep-alert';
import { AXE_RULES, renderApps, serveApps } from '../../test/test-render';
import { appsUserSweep } from '../../test/fixtures/apps';
import { json } from '../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const paused = {
  ...appsUserSweep,
  paused: true,
  paused_at: '2026-12-22T09:00:00Z',
  reason: 'The admin account admin is missing from LLDAP',
};

const box = () =>
  waitFor(() => {
    const el = document.querySelector<HTMLElement>('#user-sweep');
    if (!el) throw new Error('no #user-sweep');
    return el;
  });

describe('<UserSweepAlert>', () => {
  // The name is the parity tick's: "exactly" is case-sensitive, after the old trim (ruling R12).
  it('user sweep: Resume enabled only on exactly "resume", posts {confirm:"resume"}', async () => {
    const user = userEvent.setup();
    const sent = serveApps({
      'GET /api/keycloak/user-sweep': () => json(paused),
      'POST /api/keycloak/user-sweep/resume': () => json(appsUserSweep),
    });
    const { container } = renderApps(<UserSweepAlert />);
    const el = await box();
    expect(el).toHaveTextContent('LLDAP looks wrong — stale-record cleanup paused');
    expect(el).toHaveTextContent(
      'The admin account admin is missing from LLDAP · Keycloak keeps every user meanwhile. Check LLDAP (restore it from a backup if it lost users) before resuming.'
    );
    const input = screen.getByLabelText('Type resume to confirm');
    expect(input).toHaveAttribute('id', 'user-sweep-confirm');
    const resume = document.querySelector<HTMLButtonElement>('[data-user-sweep-resume]')!;
    expect(resume).toHaveTextContent('Resume cleanup');
    expect(resume).toBeDisabled();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    for (const word of ['resum', 'Resume', 'RESUME', 'resumes']) {
      await user.clear(input);
      await user.type(input, word);
      expect(resume).toBeDisabled();
    }
    // Trimmed, as the old page did.
    for (const word of [' resume', 'resume ']) {
      await user.clear(input);
      await user.type(input, word);
      expect(resume).toBeEnabled();
    }
    await user.clear(input);
    await user.type(input, ' resume ');
    expect(resume).toBeEnabled();
    await user.click(resume);

    await waitFor(() => expect(sent.filter((s) => s.method === 'POST')).toHaveLength(1));
    expect(sent.find((s) => s.method === 'POST')).toMatchObject({
      path: '/api/keycloak/user-sweep/resume',
      body: { confirm: 'resume' },
    });
    expect(await screen.findByText('Stale-record cleanup resumed')).toBeTruthy();
    // The answer is the new state: not paused, so the alert goes.
    await waitFor(() => expect(document.querySelector('#user-sweep')).toBeNull());
  });

  it('a refused resume shows inline, never a toast', async () => {
    const user = userEvent.setup();
    serveApps({
      'GET /api/keycloak/user-sweep': () => json(paused),
      'POST /api/keycloak/user-sweep/resume': () => json({ error: 'LLDAP still looks wrong' }, 409),
    });
    renderApps(<UserSweepAlert />);
    await box();
    await user.type(screen.getByLabelText('Type resume to confirm'), 'resume');
    await user.click(document.querySelector<HTMLButtonElement>('[data-user-sweep-resume]')!);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('LLDAP still looks wrong');
    expect(document.querySelector('#user-sweep')).toContainElement(alert);
  });

  it('no alert while the sweep runs; the waiting note after a skip of 5 minutes', async () => {
    serveApps({ 'GET /api/keycloak/user-sweep': () => json(appsUserSweep) });
    const { client } = renderApps(<UserSweepAlert />);
    await waitFor(() => expect(client.getQueryData(['user-sweep'])).toBeTruthy());
    expect(document.querySelector('#user-sweep')).toBeNull();
    cleanup();

    const since = new Date(Date.now() - 6 * 60 * 1000).toISOString();
    serveApps({
      'GET /api/keycloak/user-sweep': () =>
        json({ ...appsUserSweep, skipped: 'LLDAP is unreachable', skipped_since: since }),
    });
    renderApps(<UserSweepAlert />);
    const el = await box();
    expect(el).toHaveTextContent('Removing people deleted in LLDAP is waiting');
    expect(el).toHaveTextContent('LLDAP is unreachable. It retries every minute.');
    expect(document.querySelector('#user-sweep-confirm')).toBeNull();
    cleanup();

    serveApps({
      'GET /api/keycloak/user-sweep': () =>
        json({ ...appsUserSweep, skipped: 'LLDAP is unreachable', skipped_since: new Date().toISOString() }),
    });
    const fresh = renderApps(<UserSweepAlert />);
    await waitFor(() => expect(fresh.client.getQueryData(['user-sweep'])).toBeTruthy());
    expect(document.querySelector('#user-sweep')).toBeNull();
  });
});
