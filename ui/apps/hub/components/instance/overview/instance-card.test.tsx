import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { InstanceView } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { InstanceCard } from './instance-card';
import { useInstances } from '../../../lib/apps/queries';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { renderPage, servePage } from '../../../test/instance-render';
import { FAMILY, familyInstance, pageServers, primaryOnly, server } from '../../../test/fixtures/instance';
import { fixtureInstance } from '../../../test/fixtures/apps';
import { IMPERSONATING, json, makeSession } from '../../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const LABEL = `/api/instances/${FAMILY}/label`;
const q = (sel: string) => document.querySelector<HTMLElement>(sel);
// next/link drops the trailing slash outside the export (trailingSlash is the build's).
const href = (el: Element) => el.getAttribute('href')!.replace(/\/(\?|$)/, '$1');

/** The facts as [dt, dd] text pairs, once the directory and servers are read. */
async function facts(): Promise<[string, string][]> {
  await waitFor(() => expect(q('dl')).toHaveTextContent('(4)'));
  return [...q('dl')!.querySelectorAll('dt')].map((dt) => [dt.textContent!, dt.nextElementSibling!.textContent!]);
}

describe('<InstanceCard>', () => {
  it('label saves and says what people now see', async () => {
    const sent = servePage({
      routes: {
        [`PUT ${LABEL}`]: () => json({ ...familyInstance, label: 'Work', name: 'Nextcloud · Work' }),
      },
    });
    // The page reads the list (the header's name comes from it).
    function Page() {
      useInstances();
      return <InstanceCard inst={familyInstance} />;
    }
    const { container } = renderPage(<Page />);
    const input = await screen.findByLabelText<HTMLInputElement>('Label');
    expect(input).toHaveAttribute('id', 'pg-label');
    expect(input).toHaveAttribute('data-pg-label');
    expect(input).toHaveAttribute('maxlength', '64');
    expect(input.value).toBe('Family');
    // The app's name once the catalog is read.
    await waitFor(() =>
      expect(screen.getByText(/^Shown everywhere as/)).toHaveTextContent(
        'Shown everywhere as “Nextcloud · <label>”: the portal, My apps, the AI consent. Change it any time; nothing depends on it.'
      )
    );
    expect(q('[data-pg-label-result]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    const instancesReads = () => sent.filter((s) => s.method === 'GET' && s.path === '/api/instances').length;
    const before = instancesReads();
    await userEvent.clear(input);
    await userEvent.type(input, '  Work ');
    const save = screen.getByRole('button', { name: 'Save label' });
    expect(save).toHaveAttribute('data-pg-label-save');
    await userEvent.click(save);

    const result = await waitFor(() => {
      const r = q('[data-pg-label-result]');
      if (!r?.textContent) throw new Error('no result');
      return r;
    });
    expect(result).toHaveTextContent('Saved: people now see “Nextcloud · Work”.');
    expect(result).toHaveAttribute('role', 'status');
    // The field shows the saved, trimmed label.
    expect(input.value).toBe('Work');
    const put = sent.find((s) => s.method === 'PUT');
    expect(put).toEqual({ method: 'PUT', path: LABEL, query: '', body: { label: 'Work' } });
    // The list is read again (never written into the cache by hand).
    await waitFor(() => expect(instancesReads()).toBeGreaterThan(before));

    // Enter saves too.
    await userEvent.type(input, '{Enter}');
    await waitFor(() => expect(sent.filter((s) => s.method === 'PUT')).toHaveLength(2));
  });

  it('an unsaved label asks before leaving; a saved one does not (ruling R18)', async () => {
    servePage({
      routes: {
        [`PUT ${LABEL}`]: () => json({ ...familyInstance, label: 'Work', name: 'Nextcloud · Work' }),
      },
    });
    // A link away: the guard (capture) stops it while dirty; else this handler sees it.
    const went = vi.fn();
    // The instance as the page's ['instances'] poll hands it down.
    let poll: (i: InstanceView) => void = () => {};
    function Polled() {
      const [i, set] = React.useState<InstanceView>(familyInstance);
      poll = set;
      return <InstanceCard inst={i} />;
    }
    renderPage(
      <>
        <Polled />
        <a
          href="/elsewhere/"
          onClick={(e) => {
            e.preventDefault();
            went();
          }}
        >
          Away
        </a>
      </>
    );
    const input = await screen.findByLabelText<HTMLInputElement>('Label');
    const away = screen.getByRole('link', { name: 'Away' });

    // Clean: it goes.
    await userEvent.click(away);
    expect(went).toHaveBeenCalledOnce();

    // Typed, not saved: the old words, Stay keeps the draft.
    await userEvent.clear(input);
    await userEvent.type(input, 'Work');
    await userEvent.click(away);
    const dlg = await screen.findByRole('dialog', { name: 'Leave Nextcloud · Family?' });
    expect(went).toHaveBeenCalledOnce();
    await userEvent.click(within(dlg).getByRole('button', { name: 'Stay' }));
    expect(input.value).toBe('Work');

    // Back to the stored label: clean again.
    await userEvent.clear(input);
    await userEvent.type(input, 'Family');
    await userEvent.click(away);
    expect(went).toHaveBeenCalledTimes(2);

    // Saved (inst still has the old label until the list is read again): clean.
    await userEvent.clear(input);
    await userEvent.type(input, 'Work');
    await userEvent.click(screen.getByRole('button', { name: 'Save label' }));
    await screen.findByText('Saved: people now see “Nextcloud · Work”.');
    await userEvent.click(away);
    expect(went).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole('dialog')).toBeNull();

    // The list catches up: the field and the Saved result stay.
    act(() => poll({ ...familyInstance, label: 'Work', name: 'Nextcloud · Work' }));
    expect(input.value).toBe('Work');
    expect(screen.getByText('Saved: people now see “Nextcloud · Work”.')).toBeTruthy();
    // A later poll with another label (renamed elsewhere): the field follows it, still clean.
    act(() => poll({ ...familyInstance, label: 'Archive', name: 'Nextcloud · Archive' }));
    await waitFor(() => expect(input.value).toBe('Archive'));
    await userEvent.click(away);
    expect(went).toHaveBeenCalledTimes(4);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('label refusal shows under the field', async () => {
    const sent = servePage({
      routes: { [`PUT ${LABEL}`]: () => json({ error: 'nextcloud-family is busy: a restart is running' }, 409) },
    });
    renderPage(<InstanceCard inst={familyInstance} />);
    const input = await screen.findByLabelText<HTMLInputElement>('Label');
    const field = input.closest<HTMLElement>('[data-pg-label-field]')!;

    // An empty label is refused here, before anything is sent.
    await userEvent.clear(input);
    await userEvent.click(screen.getByRole('button', { name: 'Save label' }));
    expect(within(field).getByRole('alert')).toHaveTextContent('give the instance a label');
    expect(within(field).getByRole('alert')).toHaveAttribute('data-pg-label-result');
    expect(sent.some((s) => s.method === 'PUT')).toBe(false);

    // The Hub's refusal: next to the field, the typed value kept.
    await userEvent.type(input, 'Work');
    expect(within(field).queryByRole('alert')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Save label' }));
    expect(await within(field).findByRole('alert')).toHaveTextContent('nextcloud-family is busy: a restart is running');
    expect(input.value).toBe('Work');
    expect(input).toHaveAttribute('aria-describedby', expect.stringContaining(within(field).getByRole('alert').id));
  });

  it('facts list', async () => {
    servePage();
    const { container } = renderPage(<InstanceCard inst={familyInstance} />);
    expect(await screen.findByRole('region', { name: 'Instance' })).toBeTruthy();
    expect(await facts()).toEqual([
      ['App', 'Nextcloud nextcloud'],
      ['Instance id', FAMILY],
      ['Compose project', 'pc-nextcloud-family'],
      ['Runs on', 'primary (this server)'],
      ['Users group', 'users_nextcloud-family (4) · who is in it'],
      ['Admins group', 'admin_nextcloud-family (1)'],
      ['Keycloak clients', FAMILY],
      ['Setup choices', 'fixed since the first start (the locked ones say why under Settings)'],
    ]);
    expect(q('[data-compose-project]')).toHaveTextContent('pc-nextcloud-family');
    expect(q('[data-runs-on]')).toHaveTextContent('primary (this server)');
    // Ids are mono; the groups link to their pages on people.<domain> (the session's people_url).
    for (const id of ['nextcloud', FAMILY, 'pc-nextcloud-family']) {
      expect(within(q('dl')!).getAllByText(id).every((e) => e.closest('.font-mono'))).toBe(true);
    }
    expect(screen.getByRole('link', { name: 'users_nextcloud-family' })).toHaveAttribute(
      'href',
      'https://people.example.test/#groups/users_nextcloud-family'
    );
    expect(screen.getByRole('link', { name: 'admin_nextcloud-family' })).toHaveAttribute(
      'href',
      'https://people.example.test/#groups/admin_nextcloud-family'
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // The servers.js runsOn rule: with the primary alone, no "Runs on" line.
    servePage({ servers: primaryOnly });
    renderPage(<InstanceCard inst={familyInstance} />);
    await facts();
    await new Promise((r) => setTimeout(r, 20));
    expect(q('[data-runs-on]')).toBeNull();
    cleanup();

    // On a worker (shown even alone): its name and id; an unreachable one says so.
    const onWorker: InstanceView = { ...familyInstance, server: 'nas-garage', state: 'unreachable' };
    servePage({ servers: { ...primaryOnly, servers: [...primaryOnly.servers, server('nas-garage', 'NAS in the garage')] } });
    renderPage(<InstanceCard inst={onWorker} />);
    await facts();
    await waitFor(() => expect(q('[data-runs-on]')).toHaveTextContent('NAS in the garage nas-garage unreachable'));
    cleanup();

    // Bound to existing groups, setup not started yet; no setup choices or clients for gitea.
    servePage({ servers: pageServers });
    renderPage(<InstanceCard inst={{ ...familyInstance, groups_mode: 'existing', setup: { locked: false } }} />);
    const f = Object.fromEntries(await facts());
    expect(f['Users group']).toBe('users_nextcloud-family (4) existing group · who is in it');
    expect(f['Admins group']).toBe('admin_nextcloud-family (1) existing group');
    expect(f['Setup choices']).toBe('not started yet: every choice can still change under Settings');
    cleanup();

    servePage();
    renderPage(<InstanceCard inst={fixtureInstance('gitea')} />);
    await waitFor(() => expect(q('dl')).toHaveTextContent('(6)'));
    const dts = [...q('dl')!.querySelectorAll('dt')].map((d) => d.textContent);
    expect(dts).not.toContain('Setup choices');
    expect(dts).not.toContain('Keycloak clients');
  });

  it('who is in it links to the Groups tab', async () => {
    servePage();
    renderPage(<InstanceCard inst={familyInstance} />);
    const go = await screen.findByRole('link', { name: 'who is in it' });
    expect(go).toHaveAttribute('data-page-tab-go', 'groups');
    expect(href(go)).toBe('/apps/instance?id=' + FAMILY + '&tab=groups');
  });

  it('impersonating: Save label is read-only, with the reason', async () => {
    const sent = servePage({ session: makeSession({ impersonation: IMPERSONATING }) });
    renderPage(<InstanceCard inst={familyInstance} />);
    const save = await screen.findByRole('button', { name: 'Save label' });
    await waitFor(() => expect(save).toBeDisabled());
    expect(save.closest('[data-write-blocked]')).toHaveTextContent(READ_ONLY_REASON);
    await userEvent.type(screen.getByLabelText('Label'), '{Enter}');
    await new Promise((r) => setTimeout(r, 20));
    expect(sent.some((s) => s.method !== 'GET')).toBe(false);
  });
});
