import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { OverviewTab } from './overview-tab';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { renderPage, servePage } from '../../../test/instance-render';
import { FAMILY, familyEnableOk, familyInstance } from '../../../test/fixtures/instance';
import { fixtureInstance } from '../../../test/fixtures/apps';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const names = (root: ParentNode) =>
  [...root.querySelectorAll(':scope > section, :scope > [data-overview-col] > section')].map(
    (s) => s.querySelector('h2')!.textContent
  );

/** Rendered with the catalog read (the sign-in notes come from it). */
async function render(wide: boolean) {
  stubWide(wide);
  servePage({ lastop: { [FAMILY]: familyEnableOk } });
  const view = renderPage(<OverviewTab inst={familyInstance} />);
  await screen.findByRole('region', { name: 'Sign-in notes' });
  // The servers page lists nas-garage too: the Server card shows.
  await screen.findByRole('region', { name: 'Server' });
  return view;
}

describe('<OverviewTab>', () => {
  it('phone: containers first', async () => {
    const { container } = await render(false);
    const root = container.querySelector<HTMLElement>('[data-overview]')!;
    expect(root.querySelector('[data-overview-col]')).toBeNull();
    expect(names(root)).toEqual([
      'Containers',
      'Instance',
      'Addresses',
      'Last operation',
      'Server',
      'Sign-in notes',
      'Delete this instance',
    ]);
  });

  it('desktop: two columns as drawn', async () => {
    const { container } = await render(true);
    const cols = [...container.querySelectorAll<HTMLElement>('[data-overview] > [data-overview-col]')];
    expect(cols.map((c) => names(c))).toEqual([
      ['Instance', 'Addresses'],
      ['Containers', 'Last operation', 'Server', 'Sign-in notes', 'Delete this instance'],
    ]);
  });

  it('no sign-in notes card when the template has none', async () => {
    stubWide(true);
    servePage();
    const { container } = renderPage(<OverviewTab inst={fixtureInstance('gitea')} />);
    // The catalog is read once the App fact names it.
    await waitFor(() => expect(container.querySelector('dl')).toHaveTextContent('Gitea gitea'));
    expect(container.querySelector('[data-pg-containers]')).toHaveTextContent('Not running: stopped.');
    expect(screen.queryByRole('region', { name: 'Sign-in notes' })).toBeNull();
  });

  it('crossing 768 px mid-edit keeps the label and host editor drafts', async () => {
    // A matchMedia whose width can change, with its change listeners.
    let wide = true;
    const listeners = new Set<() => void>();
    vi.stubGlobal('matchMedia', (query: string) => ({
      get matches() {
        return query.includes('min-width: 768px') ? wide : false;
      },
      media: query,
      addEventListener: (_: string, cb: () => void) => listeners.add(cb),
      removeEventListener: (_: string, cb: () => void) => listeners.delete(cb),
    }));
    const resize = (w: boolean) =>
      act(() => {
        wide = w;
        listeners.forEach((cb) => cb());
      });

    servePage({ lastop: { [FAMILY]: familyEnableOk } });
    const { container } = renderPage(<OverviewTab inst={familyInstance} />);
    await userEvent.type(await screen.findByLabelText('Label'), ' Work');
    const office = await screen.findByLabelText<HTMLInputElement>('office');
    await userEvent.clear(office);
    await userEvent.type(office, 'work.example.org');

    resize(false);
    expect(container.querySelector('[data-overview-col]')).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>('Label').value).toBe('Family Work');
    expect(screen.getByLabelText<HTMLInputElement>('office').value).toBe('work.example.org');
    expect(screen.getByRole('button', { name: 'Save hostnames' })).toBeEnabled();

    // A result said under the label stays said too.
    await userEvent.clear(screen.getByLabelText('Label'));
    await userEvent.click(screen.getByRole('button', { name: 'Save label' }));
    expect(container.querySelector('[data-pg-label-result]')).toHaveTextContent('give the instance a label');

    resize(true);
    expect(container.querySelector('[data-overview-col]')).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Label').value).toBe('');
    expect(container.querySelector('[data-pg-label-result]')).toHaveTextContent('give the instance a label');
    expect(screen.getByLabelText<HTMLInputElement>('office').value).toBe('work.example.org');
  });

  it('vitest-axe passes', async () => {
    for (const wide of [false, true]) {
      const { container } = await render(wide);
      await waitFor(() => expect(container.querySelector('[data-pg-containers] [data-ctr]')).toBeTruthy());
      await waitFor(() => expect(container.querySelector('[data-lastop-line]')).toBeTruthy());
      expect((await axe(container, AXE_RULES)).violations).toEqual([]);
      cleanup();
    }
  });
});
