import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, cleanup, waitFor } from '@testing-library/react';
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
  return view;
}

describe('<OverviewTab>', () => {
  it('phone: containers first', async () => {
    const { container } = await render(false);
    const root = container.querySelector<HTMLElement>('[data-overview]')!;
    expect(root.querySelector('[data-overview-col]')).toBeNull();
    expect(names(root)).toEqual(['Containers', 'Instance', 'Last operation', 'Sign-in notes', 'Delete this instance']);
  });

  it('desktop: two columns as drawn', async () => {
    const { container } = await render(true);
    const cols = [...container.querySelectorAll<HTMLElement>('[data-overview] > [data-overview-col]')];
    expect(cols.map((c) => names(c))).toEqual([
      ['Instance'],
      ['Containers', 'Last operation', 'Sign-in notes', 'Delete this instance'],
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
