import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { DangerZone } from './danger-zone';
import { AXE_RULES } from '../../../test/test-render';
import { renderPage, servePage } from '../../../test/instance-render';
import { FAMILY } from '../../../test/fixtures/instance';
import { IMPERSONATING, makeSession } from '../../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('<DangerZone>', () => {
  it('danger zone opens the delete launcher', async () => {
    servePage();
    const del = { open: vi.fn() };
    const { container } = renderPage(<DangerZone id={FAMILY} />, { del });
    const card = await screen.findByRole('region', { name: 'Delete this instance' });
    expect(card).toHaveTextContent(
      'Takes a backup first unless you choose otherwise, then removes its containers, volumes, Keycloak clients, settings and its own groups.'
    );
    const go = within(card).getByRole('button', { name: 'Delete instance…' });
    expect(go).toHaveAttribute('data-page-tab-go', 'delete');
    // The destructive button is red.
    expect(go.className).toContain('text-danger-text');
    await waitFor(() => expect(go).toBeEnabled());
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(go);
    expect(del.open).toHaveBeenCalledWith(FAMILY);
    expect(del.open).toHaveBeenCalledTimes(1);
  });

  it('impersonating: Delete instance… is read-only, with the reason', async () => {
    servePage({ session: makeSession({ impersonation: IMPERSONATING }) });
    const del = { open: vi.fn() };
    renderPage(<DangerZone id={FAMILY} />, { del });
    const go = await screen.findByRole('button', { name: 'Delete instance…' });
    await waitFor(() => expect(go).toBeDisabled());
    expect(go.closest('[data-write-blocked]')).toHaveTextContent(READ_ONLY_REASON);
    await userEvent.click(go);
    expect(del.open).not.toHaveBeenCalled();
  });
});
