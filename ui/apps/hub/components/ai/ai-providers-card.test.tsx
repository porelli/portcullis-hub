import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, waitFor, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AIProvidersCard } from './ai-providers-card';
import { renderPage, servePage } from '../../test/instance-render';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { FAMILY } from '../../test/fixtures/instance';
import { json, makeSession } from '../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeEach(() => stubWide(true));

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);

function serve(session = makeSession()) {
  return servePage({ session, routes: {} });
}

const mockProviders = [
  {
    name: 'anthropic',
    label: 'Anthropic',
    kind: 'anthropic',
    your_network: false,
    network_text: 'Requests leave your network for api.anthropic.com',
  },
  {
    name: 'local-ollama',
    label: 'Ollama (local)',
    kind: 'ollama',
    your_network: true,
    network_text: '(your network)',
  },
];

describe('<AIProvidersCard>', () => {
  it('providers save asks while running, then PUT {providers}', async () => {
    const onUpdate = vi.fn();
    serve();
    renderPage(
      <AIProvidersCard
        providers={mockProviders}
        selectedProviders={['anthropic']}
        instanceId={FAMILY}
        isRunning={true}
        onUpdate={onUpdate}
      />
    );
    await waitFor(() => expect(q('[data-ai-providers-sel]')).toBeTruthy());

    // Check providers are shown
    expect(q('[data-ai-prov-sel="anthropic"]')).toBeTruthy();
    expect(q('[data-ai-prov-sel="local-ollama"]')).toBeTruthy();

    // Check network text
    const anthropicRow = q('[data-ai-prov-sel="anthropic"]')!.closest('label')!;
    expect(anthropicRow.textContent).toContain('Requests leave your network for api.anthropic.com');

    const ollamaRow = q('[data-ai-prov-sel="local-ollama"]')!.closest('label')!;
    expect(ollamaRow.textContent).toContain('(your network)');

    // Check help text
    expect(document.body.textContent).toContain('Everyone who can open this AI page can use every provider selected for it.');

    // Click Save
    await userEvent.click(q('[data-ai-prov-sel-save]')!);

    // Should show confirm with running warning
    await waitFor(() => expect(q('#cf-title')!.textContent).toContain('Save the model providers?'));
    expect(q('#cf-body')!.textContent).toContain('The app is running: saving its model providers restarts it.');
    expect(q('#cf-approve')!.textContent).toBe('Save');

    await userEvent.click(q('#cf-approve')!);
    await waitFor(() => expect(onUpdate).toHaveBeenCalled());

    expect((await axe(document.body, AXE_RULES)).violations).toEqual([]);
  });
});
