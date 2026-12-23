import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { ContainersCard } from './containers-card';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { renderPage, servePage } from '../../../test/instance-render';
import { FAMILY, familyInstance, familyStatus } from '../../../test/fixtures/instance';
import { json } from '../../../../../packages/ui/test/session-fixture';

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

const STATUS = `/api/templates/status/${FAMILY}`;
const list$ = () =>
  waitFor(() => {
    const el = document.querySelector<HTMLElement>('[data-pg-containers]');
    if (!el) throw new Error('no list');
    return el;
  });
const rowsText =(list: HTMLElement) => [...list.querySelectorAll('[data-ctr]')].map((r) => r.textContent);

describe('<ContainersCard>', () => {
  it('containers: 4 of 5 running, restarting (3 times), refresh', async () => {
    let reads = 0;
    const sent = servePage({
      routes: {
        [`GET ${STATUS}`]: () => {
          reads++;
          // After Refresh the office container is up again.
          return json(reads === 1 ? familyStatus : familyStatus.map((s) => (s.service === 'office' ? { ...s, state: 'running', status: 'running' } : s)));
        },
      },
    });
    const { container } = renderPage(<ContainersCard inst={familyInstance} />);
    const card = await screen.findByRole('region', { name: 'Containers' });
    const list = card.querySelector<HTMLElement>('[data-pg-containers]')!;
    await waitFor(() => expect(rowsText(list)).toHaveLength(5));
    expect(within(card).getByText('4 of 5 running')).toBeTruthy();
    expect(rowsText(list)).toEqual([
      'pc-nextcloud-family-app-1app · running (healthy)',
      'pc-nextcloud-family-db-1db · running (healthy)',
      'pc-nextcloud-family-redis-1redis · running',
      'pc-nextcloud-family-office-1office · restarting (3 times)',
      'pc-nextcloud-family-setup-1setup · job done',
    ]);
    // The name is mono; the state is words, never only the dot's colour.
    const office = list.querySelectorAll('[data-ctr]')[3] as HTMLElement;
    expect(within(office).getByText('pc-nextcloud-family-office-1').className).toContain('font-mono');
    expect(office.querySelector('[data-ctr-tone]')).toHaveAttribute('data-ctr-tone', 'warn');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    const refresh = within(card).getByRole('button', { name: 'Refresh' });
    expect(refresh).toHaveAttribute('data-pg-containers-reload');
    await userEvent.click(refresh);
    await waitFor(() => expect(within(card).getByText('5 of 5 running')).toBeTruthy());
    expect(rowsText(list)[3]).toBe('pc-nextcloud-family-office-1office · running');
    expect(sent.filter((s) => s.path === STATUS)).toHaveLength(2);
  });

  it('an instance that is not running says so and reads nothing', async () => {
    const sent = servePage();
    renderPage(<ContainersCard inst={{ ...familyInstance, state: 'disabled' }} />);
    const list = await list$();
    expect(list).toHaveTextContent('Not running: stopped.');
    await new Promise((r) => setTimeout(r, 20));
    expect(sent.some((s) => s.path === STATUS)).toBe(false);
  });

  it('no containers, and a refused read inline', async () => {
    servePage({ status: { [FAMILY]: [] } });
    renderPage(<ContainersCard inst={familyInstance} />);
    const list = await list$();
    await waitFor(() => expect(list).toHaveTextContent("No containers found: the app isn't running."));
    cleanup();

    servePage({ routes: { [`GET ${STATUS}`]: () => json({ error: 'the engine is not verified' }, 503) } });
    renderPage(<ContainersCard inst={familyInstance} />);
    const card = await screen.findByRole('region', { name: 'Containers' });
    expect(await within(card).findByRole('alert')).toHaveTextContent('the engine is not verified');
  });
});
