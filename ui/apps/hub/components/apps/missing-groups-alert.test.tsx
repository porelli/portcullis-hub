import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { MissingGroupsAlert } from './missing-groups-alert';
import { AXE_RULES, renderApps, serveApps } from '../../test/test-render';
import { appsMissingGroups } from '../../test/fixtures/apps';
import { json } from '../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const find = (sel: string) =>
  waitFor(() => {
    const el = document.querySelector<HTMLElement>(sel);
    if (!el) throw new Error('no ' + sel);
    return el;
  });

const twoApps = {
  instances: [
    ...appsMissingGroups.instances,
    { instance: 'gitea', creatable: ['users_gitea', 'admin_gitea'], other: ['family'] },
  ],
};

describe('<MissingGroupsAlert>', () => {
  it('missing groups: Create posts {id}; Create missing groups posts {}', async () => {
    const user = userEvent.setup();
    const sent = serveApps({
      'GET /api/instances/missing-groups': () => json(twoApps),
      'POST /api/instances/missing-groups': () =>
        json({ results: [{ instance: 'homeassistant', created: ['users_homeassistant'] }] }),
    });
    const { container } = renderApps(<MissingGroupsAlert />);
    const box = await find('#missing-groups');
    expect(box).toHaveTextContent('Missing groups · nobody can sign in to these apps');
    const all = box.querySelector<HTMLButtonElement>('[data-create-groups=""]')!;
    expect(all).toHaveTextContent('Create missing groups');

    const ha = box.querySelector<HTMLButtonElement>('[data-create-groups="homeassistant"]')!;
    expect(ha).toHaveTextContent('Create');
    const haLine = ha.closest('[data-missing-item]')!;
    expect(within(haLine as HTMLElement).getByRole('link', { name: 'homeassistant' })).toHaveAttribute(
      'href',
      '/apps/instance/?id=homeassistant'
    );
    expect(haLine).toHaveTextContent('homeassistant missing: users_homeassistant');
    expect(within(haLine as HTMLElement).getByRole('link', { name: 'users_homeassistant' })).toHaveAttribute(
      'href',
      'https://people.example.test/#groups/users_homeassistant'
    );
    const giteaLine = box.querySelector('[data-create-groups="gitea"]')!.closest('[data-missing-item]')!;
    expect(giteaLine).toHaveTextContent(
      'gitea missing: users_gitea, admin_gitea · missing (create on the people page): family'
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    await user.click(ha);
    expect(await screen.findByText('Groups created')).toBeTruthy();
    await user.click(all);
    await waitFor(() => expect(sent.filter((s) => s.method === 'POST')).toHaveLength(2));
    expect(sent.filter((s) => s.method === 'POST').map((s) => s.body)).toEqual([{ ids: ['homeassistant'] }, {}]);
  });

  it('a result with an error or warnings shows inline, never a toast', async () => {
    const user = userEvent.setup();
    serveApps({
      'GET /api/instances/missing-groups': () => json(appsMissingGroups),
      'POST /api/instances/missing-groups': () =>
        json({ results: [{ instance: 'homeassistant', error: 'LLDAP refused the group' }] }),
    });
    renderApps(<MissingGroupsAlert />);
    const box = await find('#missing-groups');
    await user.click(box.querySelector<HTMLButtonElement>('[data-create-groups="homeassistant"]')!);
    const alert = await within(box).findByRole('alert');
    expect(alert).toHaveTextContent('No group created — homeassistant: LLDAP refused the group');
    expect(screen.queryByText('Groups created')).toBeNull();
  });

  it('warnings stay when the refetch lists nothing; dismiss clears them', async () => {
    const user = userEvent.setup();
    let report: unknown = appsMissingGroups;
    serveApps({
      'GET /api/instances/missing-groups': () => json(report),
      'POST /api/instances/missing-groups': () => {
        report = { instances: [] };
        return json({
          results: [
            { instance: 'homeassistant', created: ['users_homeassistant'], warnings: ['Keycloak sync is late'] },
          ],
        });
      },
    });
    renderApps(<MissingGroupsAlert />);
    const box = await find('#missing-groups');
    await user.click(box.querySelector<HTMLButtonElement>('[data-create-groups="homeassistant"]')!);
    // The refetch answered no instances: the box stays with the warning.
    await waitFor(() => expect(document.querySelector('[data-missing-item]')).toBeNull());
    const alert = within(await find('#missing-groups')).getByRole('alert');
    expect(alert).toHaveTextContent('Created users_homeassistant — Keycloak sync is late');
    expect(screen.queryByText('Groups created')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Dismiss the message' }));
    await waitFor(() => expect(document.querySelector('#missing-groups')).toBeNull());
  });

  it('"No group created" is a note, not a refusal', async () => {
    const user = userEvent.setup();
    serveApps({
      'GET /api/instances/missing-groups': () => json(appsMissingGroups),
      'POST /api/instances/missing-groups': () => json({ results: [{ instance: 'homeassistant' }] }),
    });
    renderApps(<MissingGroupsAlert />);
    const box = await find('#missing-groups');
    await user.click(box.querySelector<HTMLButtonElement>('[data-create-groups="homeassistant"]')!);
    const note = await within(box).findByRole('status');
    expect(note).toHaveTextContent('No group created');
    expect(within(box).queryByRole('alert')).toBeNull();
  });

  it('no Create missing groups when nothing is creatable; no box when nothing is missing', async () => {
    serveApps({
      'GET /api/instances/missing-groups': () => json({ instances: [{ instance: 'gitea', other: ['family'] }] }),
    });
    renderApps(<MissingGroupsAlert />);
    const box = await find('#missing-groups');
    expect(box.querySelector('[data-create-groups]')).toBeNull();
    cleanup();

    serveApps({ 'GET /api/instances/missing-groups': () => json({ instances: [] }) });
    const { client } = renderApps(<MissingGroupsAlert />);
    await waitFor(() => expect(client.getQueryData(['missing-groups'])).toBeTruthy());
    expect(document.querySelector('#missing-groups')).toBeNull();
  });
});
