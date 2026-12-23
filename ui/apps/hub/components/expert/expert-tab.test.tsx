import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { InstancePage } from '../instance/instance-page';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { FAMILY } from '../../test/fixtures/instance';
import { familyCompose, familyEnv } from '../../test/fixtures/expert';
import { json } from '../../../../packages/ui/test/session-fixture';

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

const q = (sel: string) => document.querySelector<HTMLElement>(sel);

describe('<ExpertTab>', () => {
  it('?tab=expert shows the env table, the compose layers and the shell, in order', async () => {
    servePage({
      routes: {
        [`GET /api/instances/${FAMILY}/env`]: () => json(familyEnv),
        [`GET /api/templates/compose/${FAMILY}`]: () => json(familyCompose),
      },
    });
    const { container } = renderPage(<InstancePage id={FAMILY} tab="expert" />);
    await waitFor(() => expect(q('[data-ipane="expert"] [data-env-row="PHP_MEMORY_LIMIT"]')).toBeTruthy());
    await waitFor(() => expect(q('[data-x-term-svc]')).toBeTruthy());
    const pane = q('[data-ipane="expert"]')!;
    expect(screen.getByRole('heading', { name: 'Environment variables' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Container shell' })).toBeTruthy();
    const order = ['[data-env-box]', '[data-x-files]', '[data-x-override]', '[data-x-term-out]'].map((s) => pane.querySelector(s)!);
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    // The shell's services are compose.yml's.
    expect([...q('[data-x-term-svc]')!.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['app', 'db']);
    expect(pane).not.toHaveTextContent('This tab is built in Plan');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('a failed read says so where it belongs', async () => {
    servePage({
      routes: {
        [`GET /api/instances/${FAMILY}/env`]: () => json({ error: 'instance not found: nextcloud-family' }, 404),
        [`GET /api/templates/compose/${FAMILY}`]: () => json({ error: 'boom' }, 500),
      },
    });
    renderPage(<InstancePage id={FAMILY} tab="expert" />);
    await waitFor(() => expect(q('[data-env-box]')).toHaveTextContent('Failed to load expert data: instance not found: nextcloud-family'));
    await waitFor(() => expect(q('[data-x-compose]')).toHaveTextContent('Failed to load expert data: boom'));
  });
});
