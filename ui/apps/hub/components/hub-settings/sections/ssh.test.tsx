/**
 * Plan 7g: the SSH section file: the old root #ssh-settings-root (the only
 * root), holding the SSH card; the status line from its read.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import type { SSHSettingsView } from '@portcullis/api';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { renderSSH, serveSSH } from '../../ssh/test-helpers';
import { SectionStatusLine, SectionStatusProvider } from '../section-status';
import { SshSection } from './ssh';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/settings',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const VIEW: SSHSettingsView = {
  enabled: false,
  default_ttl_hours: 8,
  user_cas: ['ssh-ed25519 AAAAuser user-ca'],
  host_cas: ['ssh-ed25519 AAAAhost host-ca'],
  user_ca_fp: 'SHA256:UserCAfingerprint0000000000000000000000000',
  host_ca_fp: 'SHA256:HostCAfingerprint0000000000000000000000000',
  problems: [],
  cli_client_ready: false,
};

describe('<SshSection>', () => {
  it('the old root, holding the SSH card', async () => {
    serveSSH({ 'GET /api/ssh/settings': () => json(VIEW) });
    const { container } = renderSSH(
      <SectionStatusProvider>
        <SectionStatusLine />
        <SshSection query={new URLSearchParams()} />
      </SectionStatusProvider>
    );
    const card = await screen.findByRole('region', { name: 'SSH' });
    expect([...container.querySelectorAll('[id$="-root"]')].map((e) => e.id)).toEqual(['ssh-settings-root']);
    expect(container.querySelector('#ssh-settings-root')!.contains(card)).toBe(true);
    expect(screen.getByRole('heading', { level: 2, name: 'SSH' })).toBeTruthy();
    await waitFor(() => expect(container.querySelector('[data-settings-status]')?.textContent).toBe('SSH access is off'));
  });
});
