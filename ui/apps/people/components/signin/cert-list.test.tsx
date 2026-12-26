import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { ConfirmProvider } from '@portcullis/ui';
import { json, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { CertList } from './cert-list';
import { signinView } from '../../test/signin-fixtures';
import { SESSIONS, findEl } from '../../test/person-fixtures';

const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('<CertList>', () => {
  it('revoke on live certificates only; the confirm', async () => {
    mockApi({ 'GET /api/session': () => json(SESSIONS.alice) });
    const revoked: string[] = [];
    const user = userEvent.setup();
    const { container } = renderWithSession(
      <ConfirmProvider>
        <CertList
          view={signinView()}
          kind="browser"
          mode="person"
          user="bob"
          onRevoke={async (s) => void revoked.push(s)}
        />
        <CertList view={signinView()} kind="yubikey" mode="person" user="bob" />
      </ConfirmProvider>
    );
    await findEl(container, '[data-msi-cert="4F2A9C01"]');
    // Newest first; tags in words.
    expect([...container.querySelectorAll('[data-msi-cert]')].map((l) => l.getAttribute('data-msi-cert'))).toEqual([
      '4F2A9C01',
      '4F2A9C00',
      '3E000001',
      '7E00B1C5',
    ]);
    expect(container.querySelector('[data-msi-cert="3E000001"]')).toHaveTextContent('expired');
    expect(container.querySelector('[data-msi-cert="7E00B1C5"]')).toHaveTextContent('revoked');
    // Revoke only on the two live browser certificates.
    const btns = [...container.querySelectorAll<HTMLElement>('[data-msi-act="revoke"]')];
    expect(btns.map((b) => [b.dataset.serial, b.dataset.kind])).toEqual([
      ['4F2A9C01', 'browser'],
      ['4F2A9C00', 'browser'],
    ]);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    await waitFor(() => expect(btns[0]).not.toBeDisabled());
    await user.click(btns[0]!);
    const dlg = await screen.findByRole('dialog', { name: 'Revoke bob’s browser certificate 4F2A9C01?' });
    expect(dlg).toHaveTextContent('It stops working within a minute and can’t be used again.');
    expect(document.activeElement).toHaveTextContent('Cancel');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(revoked).toEqual([]);
    await user.click(btns[0]!);
    await screen.findByRole('dialog');
    await user.click(screen.getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(revoked).toEqual(['4F2A9C01']));
    cleanup();

    // Self mode: "your".
    mockApi({ 'GET /api/session': () => json(SESSIONS.bob) });
    const r = renderWithSession(
      <ConfirmProvider>
        <CertList view={signinView()} kind="browser" mode="self" onRevoke={async () => {}} />
      </ConfirmProvider>
    );
    const b = await findEl(r.container, '[data-msi-act="revoke"]');
    await waitFor(() => expect(b).not.toBeDisabled());
    await user.click(b);
    expect(
      await screen.findByRole('dialog', { name: 'Revoke your browser certificate 4F2A9C01?' })
    ).toBeInTheDocument();
  });
});
