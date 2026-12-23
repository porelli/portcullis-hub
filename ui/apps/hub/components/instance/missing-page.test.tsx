import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { MissingPage } from './missing-page';
import { AXE_RULES } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// next/link drops the trailing slash outside the export (trailingSlash is the build's).
const APPS_HREF = /^\/apps\/?$/;

describe('<MissingPage>', () => {
  it('missing: not installed offers Install…; unknown says There is no instance', async () => {
    servePage();
    const setup = { open: vi.fn() };
    const first = renderPage(<MissingPage id="matrix-synapse" />, { setup });
    expect(await screen.findByRole('heading', { level: 1, name: "Matrix Synapse isn't installed." })).toBeTruthy();
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(crumbs).toHaveTextContent('Apps / Matrix Synapse');
    const apps = within(crumbs).getByRole('link', { name: 'Apps' });
    expect(apps.getAttribute('href')).toMatch(APPS_HREF);
    expect(apps).toHaveAttribute('data-goto-tab', 'apps');
    await userEvent.click(screen.getByRole('button', { name: 'Install…' }));
    expect(setup.open).toHaveBeenCalledWith('matrix-synapse');
    expect((await axe(first.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    servePage();
    const second = renderPage(<MissingPage id="nextcloud-old" />);
    const h = await screen.findByRole('heading', { level: 1, name: /There is no instance/ });
    expect(h).toHaveTextContent('There is no instance nextcloud-old.');
    expect(within(h).getByText('nextcloud-old', { selector: '.font-mono' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Install…' })).toBeNull();
    const back = screen.getByRole('link', { name: 'Back to Apps' });
    expect(back.getAttribute('href')).toMatch(APPS_HREF);
    expect(back).toHaveAttribute('data-goto-tab', 'apps');
    expect((await axe(second.container, AXE_RULES)).violations).toEqual([]);
  });
});
