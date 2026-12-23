import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { PortDefinition, SettingsPanel } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { HostPorts } from './host-ports';
import { type Draft, body, initDraft } from '../../lib/settings/draft';
import { portKey } from '../../lib/settings/errors';
import { SAMBA, sambaPanel } from '../../test/fixtures/settings';
import { renderEditor, serveEditors } from '../../test/editor-render';
import { AXE_RULES } from '../../test/test-render';
import { IMPERSONATING, makeSession } from '../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The session has loaded (the block renders under it). */
async function ready() {
  await waitFor(() => expect(screen.queryByTestId('pc-session-loading')).toBeNull());
  await act(async () => {});
}

function Host({ panel, report, errors }: { panel: SettingsPanel; report: (d: Draft) => void; errors?: Record<string, string> }) {
  const [d, setD] = React.useState(() => initDraft(panel, undefined, SAMBA));
  React.useEffect(() => report(d), [report, d]);
  return <HostPorts draft={d} dispatch={(fn) => setD((x) => fn(x))} errors={errors} />;
}

function show(panel: SettingsPanel = sambaPanel, errors?: Record<string, string>, session = makeSession()) {
  serveEditors({}, session);
  const seen: { d?: Draft } = {};
  const r = renderEditor(<Host panel={panel} report={(d) => void (seen.d = d)} errors={errors} />);
  return { ...r, seen };
}

const row = (c: HTMLElement, key: string) => c.querySelector<HTMLElement>('[data-port-row="' + key + '"]')!;
const input = (c: HTMLElement, key: string) => c.querySelector<HTMLInputElement>('input[data-port="' + key + '"]')!;
const LAN_SMB =
  'SMB will listen on every interface of this server: bind it to a LAN address, or make sure your firewall or router blocks port 445 from the internet (Docker-published ports bypass ufw).';

describe('<HostPorts>', () => {
  it('ports reset and LAN-only warning', async () => {
    const { container, seen } = show();
    await ready();
    expect(container).toHaveTextContent('Host ports');
    const smb = row(container, 'SMB_PORT');
    expect(smb.querySelector('[data-port-meta]')).toHaveTextContent(/^SMB\s*TCP\s*LAN only\s*→ :445$/);
    expect(smb).toHaveTextContent('Should be reachable only from your local networks or VPN.');
    expect(input(container, 'SMB_PORT')).toHaveValue(445);
    expect(input(container, 'SMB_PORT')).toHaveAccessibleName('SMB host port');
    expect(input(container, 'SMB_PORT_BIND')).toHaveValue('0.0.0.0');
    expect(input(container, 'SMB_PORT_BIND')).toHaveAccessibleName('SMB bind address');
    expect(smb).toHaveTextContent('Leave the host port empty to disable this binding.');
    // 0.0.0.0 on a LAN-only port: the warning, as drawn.
    expect(smb.querySelector('[data-port-lan-warn]')).toHaveTextContent(LAN_SMB);
    // Bound to a LAN address: none.
    const nb = row(container, 'NETBIOS_PORT');
    expect(input(container, 'NETBIOS_PORT_BIND')).toHaveValue('192.168.1.10');
    expect(nb.querySelector('[data-port-lan-warn]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Bind SMB to a LAN address: the warning goes; the body has the ports.
    await userEvent.clear(input(container, 'SMB_PORT_BIND'));
    await userEvent.type(input(container, 'SMB_PORT_BIND'), '192.168.1.10');
    expect(smb.querySelector('[data-port-lan-warn]')).toBeNull();
    await userEvent.clear(input(container, 'SMB_PORT'));
    await userEvent.type(input(container, 'SMB_PORT'), '1445');
    expect(body(seen.d!).ports).toEqual({ ...sambaPanel.ports, SMB_PORT: '1445', SMB_PORT_BIND: '192.168.1.10' });

    // NetBIOS on every interface (::): the warning names it.
    await userEvent.clear(input(container, 'NETBIOS_PORT_BIND'));
    await userEvent.type(input(container, 'NETBIOS_PORT_BIND'), '::');
    expect(nb.querySelector('[data-port-lan-warn]')).toHaveTextContent('NetBIOS will listen on every interface of this server');

    // Reset puts SMB back to its definition; the warning returns.
    const reset = smb.querySelector<HTMLButtonElement>('[data-action="port-reset"]')!;
    expect(reset).toHaveAttribute('data-key', 'SMB_PORT');
    expect(reset).toHaveAccessibleName('Reset SMB');
    await userEvent.click(reset);
    expect(input(container, 'SMB_PORT')).toHaveValue(445);
    expect(input(container, 'SMB_PORT_BIND')).toHaveValue('0.0.0.0');
    expect(smb.querySelector('[data-port-lan-warn]')).toHaveTextContent(LAN_SMB);
    expect(body(seen.d!).ports).toEqual({ ...sambaPanel.ports, NETBIOS_PORT_BIND: '::' });
  });

  it('an empty host port shows no LAN-only warning', async () => {
    const { container, seen } = show();
    await ready();
    const smb = row(container, 'SMB_PORT');
    expect(smb.querySelector('[data-port-lan-warn]')).toHaveTextContent(LAN_SMB);
    // Emptied: the binding is disabled, so there is no port to warn about.
    await userEvent.clear(input(container, 'SMB_PORT'));
    expect(input(container, 'SMB_PORT')).toHaveValue(null);
    expect(body(seen.d!).ports).toEqual({ ...sambaPanel.ports, SMB_PORT: '' });
    expect(smb.querySelector('[data-port-lan-warn]')).toBeNull();
    expect(smb).not.toHaveTextContent('will listen on every interface');
    // A port again: the warning is back.
    await userEvent.type(input(container, 'SMB_PORT'), '445');
    expect(smb.querySelector('[data-port-lan-warn]')).toHaveTextContent(LAN_SMB);
  });

  it('range and host-network ports, required, and a refusal at its row', async () => {
    const defs: PortDefinition[] = [
      { ...sambaPanel.port_definitions![0]!, key: 'RTP', label: 'RTP', range: '10000-10100', default: 0, lan_only: false, description: 'Media ports.' },
      { ...sambaPanel.port_definitions![0]!, key: 'DNS', label: 'DNS', protocol: 'udp', container: 53, default: 53, network_mode_host: true, required: true, lan_only: false },
      { ...sambaPanel.port_definitions![0]!, key: 'WEB', label: 'Web', container: 80, default: 8080, required: true, lan_only: false },
    ];
    const { container } = show({ ...sambaPanel, port_definitions: defs, ports: {} }, { [portKey('WEB')]: 'bind address for WEB must be an IP address' });
    await ready();
    const rtp = row(container, 'RTP');
    expect(rtp.querySelector('[data-port-meta]')).toHaveTextContent(/^RTP\s*TCP\s*range$/);
    expect(rtp).toHaveTextContent('Media ports.');
    expect(input(container, 'RTP')).toHaveValue('10000-10100');
    expect(rtp).toHaveTextContent('low-high; the app binds these host ports itself.');
    expect(rtp.querySelector('[data-action="port-reset"]')).toBeNull();
    const dns = row(container, 'DNS');
    expect(dns.querySelector('[data-port-meta]')).toHaveTextContent(/^DNS\s*UDP\s*host net\s*→ :53$/);
    expect(input(container, 'DNS')).toHaveAttribute('placeholder', 'required');
    expect(dns).toHaveTextContent('Host network: the app binds this host port itself.');
    expect(input(container, 'DNS_BIND')).toBeNull();
    const web = row(container, 'WEB');
    expect(input(container, 'WEB')).toHaveValue(8080);
    expect(web).not.toHaveTextContent('Leave the host port empty');
    const err = web.querySelector('[data-port-err]')!;
    expect(err).toHaveAttribute('role', 'alert');
    expect(err).toHaveTextContent('bind address for WEB must be an IP address');
    expect(rtp.querySelector('[data-port-err]')).toBeNull();
  });

  it('no port definitions: nothing', async () => {
    const { container } = show({ ...sambaPanel, port_definitions: [] });
    await ready();
    expect(container.querySelector('[data-ports]')).toBeNull();
  });

  it('while impersonating, inputs and Reset are off with the reason', async () => {
    const { container } = show(sambaPanel, undefined, makeSession({ impersonation: IMPERSONATING }));
    await screen.findAllByText(READ_ONLY_REASON);
    for (const el of Array.from(container.querySelectorAll<HTMLInputElement>('input, button'))) expect(el).toBeDisabled();
  });
});
