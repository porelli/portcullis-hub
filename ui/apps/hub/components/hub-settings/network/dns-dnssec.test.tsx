/**
 * Plan 7b Task 7: a plan's DNSSEC (was web/dns.js dnssecBlock and its
 * Copy / sign clicks; data-dns-dnssec, data-dns-copy, data-dnssec-sign,
 * confirm 'Turns on signing for the whole zone ' + zone + '. Continue?'):
 * the state, the DS rows with Copy, and signing, which is only ever
 * turned on, only where the server says can_sign.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { DNSPlanDNSSEC } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { DNSDNSSEC, ZONE_CHANGED_TEXT } from './dns-dnssec';
import { renderNetwork, serveNetwork, writes } from './test-helpers';

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const NAME = 'team-b.example.org';
const UNSIGNED: DNSPlanDNSSEC = { state: 'unsigned', zone: 'example.org', provider_can_sign: true, ds: [], steps: [], can_sign: true };
const SECURE: DNSPlanDNSSEC = {
  state: 'secure',
  zone: 'example.org',
  provider_can_sign: true,
  ds: [
    { key_tag: 2371, algorithm: 13, digest_type: 2, digest: '9F3C5D2E7A41B' + 'C'.repeat(51) },
    { key_tag: 4410, algorithm: 13, digest_type: 4, digest: 'ABCDEF' },
  ],
  steps: ['Add the DS record at your registrar.', '<img src=x onerror=alert(1)>'],
  can_sign: false,
};

async function show(d: DNSPlanDNSSEC, o: { main?: boolean; impersonating?: boolean; routes?: Parameters<typeof serveNetwork>[0] } = {}) {
  const sent = serveNetwork(o.routes ?? {}, { impersonating: o.impersonating });
  const onSigned = vi.fn();
  const r = renderNetwork(
    <DNSDNSSEC d={d} main={!!o.main} name={NAME} provider={o.main ? undefined : 'cloudflare'} onSigned={onSigned} />
  );
  await waitFor(() => expect(r.container.querySelector('[data-dns-dnssec]')).not.toBeNull());
  return { ...r, sent, onSigned, root: r.container.querySelector<HTMLElement>('[data-dns-dnssec]')! };
}

describe('a plan’s DNSSEC', () => {
  it('DS rows copy their line', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { root, sent, container } = await show(SECURE, { impersonating: true });
    expect(root.textContent).toContain('DNSSEC (zone example.org):');
    expect(root.textContent).toContain('secure');
    expect(root.textContent).toContain('Add the DS record at your registrar.');
    expect(root.querySelector('img')).toBeNull();
    const digest = within(root).getByText(SECURE.ds![0]!.digest);
    expect(digest.className).toMatch(/overflow-wrap:anywhere/);
    expect(root.querySelector('[data-dnssec-sign]')).toBeNull();
    // Copy works while impersonating (nothing is written).
    const copy = root.querySelector<HTMLButtonElement>('[data-dns-copy="1"]')!;
    expect(copy).not.toBeDisabled();
    await userEvent.click(copy);
    expect(writeText).toHaveBeenCalledWith('4410 13 4 ABCDEF');
    await screen.findByText('DS copied: 4410 13 4 ABCDEF');
    await userEvent.click(root.querySelector<HTMLButtonElement>('[data-dns-copy="0"]')!);
    expect(writeText).toHaveBeenLastCalledWith(`2371 13 2 ${SECURE.ds![0]!.digest}`);
    expect(writes(sent)).toEqual([]);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // A clipboard failure: select it yourself, inline.
    writeText.mockRejectedValueOnce(new Error('denied'));
    await userEvent.click(root.querySelector<HTMLButtonElement>('[data-dns-copy="1"]')!);
    expect(await within(root).findByText('Select the DS and copy it.')).toBeTruthy();
  });

  it('a domain that is its own zone: no "not only"', async () => {
    const { root } = await show({ ...UNSIGNED, zone: NAME });
    await userEvent.click(root.querySelector<HTMLButtonElement>('[data-dnssec-sign]')!);
    const dlg = await screen.findByRole('dialog', { name: `Turn on DNSSEC signing for ${NAME}?` });
    expect(dlg.textContent).toContain(`Cloudflare signs the whole zone ${NAME}. Then add the DS record`);
    expect(dlg.textContent).not.toContain('not only');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
  });

  it('signing asks for the whole zone, then posts enable true', async () => {
    const raws: string[] = [];
    const { root, sent, onSigned, container } = await show(UNSIGNED, {
      routes: {
        [`POST /api/domains/${NAME}/dnssec`]: async (req) => {
          raws.push(await req.clone().text());
          return json({}, 202);
        },
      },
    });
    expect(root.textContent).toContain('unsigned');
    expect(root.textContent).toContain('The provider can sign this zone.');
    const sign = root.querySelector<HTMLButtonElement>('[data-dnssec-sign]')!;
    expect(sign.textContent).toContain('Turn on DNSSEC signing…');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Cancel sends nothing.
    await userEvent.click(sign);
    let dlg = await screen.findByRole('dialog', { name: 'Turn on DNSSEC signing for example.org?' });
    expect(dlg.textContent).toContain(
      `Cloudflare signs the whole zone example.org, not only ${NAME}. Then add the DS record it shows at your registrar; until you do, the zone stays unsigned for resolvers.`
    );
    const cancel = within(dlg).getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(cancel);
    await userEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent)).toEqual([]);

    // Approve sends exactly {"enable":true}.
    await userEvent.click(sign);
    dlg = await screen.findByRole('dialog', { name: 'Turn on DNSSEC signing for example.org?' });
    await userEvent.click(within(dlg).getByRole('button', { name: 'Turn on signing' }));
    await screen.findByText('Turning on DNSSEC signing for example.org: add the DS it shows at your registrar.');
    expect(raws).toEqual(['{"enable":true}']);
    // Final review M2: the provider comes from the row; the domains list is never read again here.
    expect(sent.filter((s) => s.method === 'GET' && s.path === '/api/domains')).toEqual([]);
    expect(writes(sent).map((w) => [w.method, w.path])).toEqual([['POST', `/api/domains/${NAME}/dnssec`]]);
    await waitFor(() => expect(onSigned).toHaveBeenCalledTimes(1));
    cleanup();

    // can_sign false: no button, whatever the provider or state says.
    const r2 = await show({ ...UNSIGNED, can_sign: false });
    expect(r2.root.querySelector('[data-dnssec-sign]')).toBeNull();
    expect(r2.root.textContent).not.toContain('The provider can sign this zone.');
    cleanup();

    // No element offers to turn signing off, in any state.
    for (const d of [UNSIGNED, SECURE, { ...SECURE, can_sign: true }]) {
      const r = await show(d);
      expect(r.root.textContent).not.toMatch(/turn (signing )?off|disable|stop signing/i);
      cleanup();
    }
    const src = readFileSync(join(__dirname, 'dns-dnssec.tsx'), 'utf8');
    expect(src).not.toContain('enable: false');
    expect(src).not.toMatch(/disable/i);
  });

  it('would_sign_zone: a note, a ticked checkbox, then the zone in confirm_zone_signing', async () => {
    const raws: string[] = [];
    const { root, sent, onSigned, container } = await show(
      { ...UNSIGNED, would_sign_zone: 'example.org' },
      {
        routes: {
          [`POST /api/domains/${NAME}/dnssec`]: async (req) => {
            raws.push(await req.clone().text());
            return json({}, 202);
          },
        },
      }
    );
    // The note before any click (the main domain's zone: example.org).
    const note = root.querySelector<HTMLElement>('[data-dnssec-would-sign]')!;
    expect(note.textContent).toBe(
      `Turning on signing for ${NAME} signs the whole zone example.org, not only ${NAME}. That is your main domain's zone: example.org is signed too.`
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(root.querySelector<HTMLButtonElement>('[data-dnssec-sign]')!);
    const dlg = await screen.findByRole('dialog', { name: 'Turn on DNSSEC signing for example.org?' });
    expect(dlg.querySelector('[data-dnssec-would-sign-dialog]')!.textContent).toContain("That is your main domain's zone");
    const approve = within(dlg).getByRole('button', { name: 'Turn on signing' });
    expect(approve).toBeDisabled();
    // A click without the tick sends nothing (the button is disabled).
    await userEvent.click(approve);
    expect(writes(sent)).toEqual([]);
    const ack = dlg.querySelector<HTMLInputElement>('[data-dnssec-zone-ack]')!;
    expect(within(dlg).getByLabelText('I confirm turning on DNSSEC signing for the whole zone example.org.')).toBe(ack);
    await userEvent.click(ack);
    expect(approve).not.toBeDisabled();
    await userEvent.click(approve);
    await screen.findByText('Turning on DNSSEC signing for example.org: add the DS it shows at your registrar.');
    expect(raws).toEqual(['{"enable":true,"confirm_zone_signing":"example.org"}']);
    await waitFor(() => expect(onSigned).toHaveBeenCalledTimes(1));
    cleanup();

    // A parent zone that isn't the main domain's: no main-domain words.
    const r2 = await show({ ...UNSIGNED, zone: 'family.net', would_sign_zone: 'family.net' });
    expect(r2.root.querySelector('[data-dnssec-would-sign]')!.textContent).toBe(
      `Turning on signing for ${NAME} signs the whole zone family.net, not only ${NAME}.`
    );
    cleanup();
    // No would_sign_zone: no note, no checkbox.
    const r3 = await show(UNSIGNED);
    expect(r3.root.querySelector('[data-dnssec-would-sign]')).toBeNull();
    await userEvent.click(r3.root.querySelector<HTMLButtonElement>('[data-dnssec-sign]')!);
    const d3 = await screen.findByRole('dialog');
    expect(d3.querySelector('[data-dnssec-zone-ack]')).toBeNull();
  });

  it('the server’s zone_signing_needs_confirm stays in the dialog', async () => {
    const { root } = await show(
      { ...UNSIGNED, would_sign_zone: 'example.org' },
      {
        routes: {
          [`POST /api/domains/${NAME}/dnssec`]: () =>
            new Response(JSON.stringify({ error: 'confirm_zone_signing names "x", but signing turns on the zone example.org', zone: 'example.org' }), {
              status: 409,
              headers: { 'Content-Type': 'application/json', 'X-Portcullis-Error-Kind': 'zone_signing_needs_confirm' },
            }),
        },
      }
    );
    await userEvent.click(root.querySelector<HTMLButtonElement>('[data-dnssec-sign]')!);
    const dlg = await screen.findByRole('dialog');
    await userEvent.click(dlg.querySelector<HTMLInputElement>('[data-dnssec-zone-ack]')!);
    await userEvent.click(within(dlg).getByRole('button', { name: 'Turn on signing' }));
    expect((await within(dlg).findByRole('alert')).textContent).toBe(ZONE_CHANGED_TEXT(NAME));
  });

  it('impersonation: the note shows, signing stays off', async () => {
    const { root, sent } = await show({ ...UNSIGNED, would_sign_zone: 'example.org' }, { impersonating: true });
    expect(root.querySelector('[data-dnssec-would-sign]')).not.toBeNull();
    const sign = root.querySelector<HTMLButtonElement>('[data-dnssec-sign]')!;
    expect(sign).toBeDisabled();
    await userEvent.click(sign);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes(sent)).toEqual([]);
  });

  it('a refused signing stays in the dialog', async () => {
    const { root } = await show(UNSIGNED, {
      routes: { [`POST /api/domains/${NAME}/dnssec`]: () => json({ error: 'cloudflare: zone is locked' }, 409) },
    });
    await userEvent.click(root.querySelector<HTMLButtonElement>('[data-dnssec-sign]')!);
    const dlg = await screen.findByRole('dialog');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Turn on signing' }));
    expect((await within(dlg).findByRole('alert')).textContent).toBe('cloudflare: zone is locked');
  });

  it('impersonation disables signing', async () => {
    const { root, sent } = await show(UNSIGNED, { impersonating: true });
    const sign = root.querySelector<HTMLButtonElement>('[data-dnssec-sign]')!;
    expect(sign).toBeDisabled();
    expect(sign).toHaveAttribute('title', READ_ONLY_REASON);
    await userEvent.click(sign);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes(sent)).toEqual([]);
  });

  it('the main plan: the server command, never signing', async () => {
    const { root } = await show({ ...UNSIGNED, can_sign: true }, { main: true });
    expect(root.querySelector('[data-dnssec-sign]')).toBeNull();
    expect(root.textContent).toContain('On the server: ./portcullis dns setup');
    cleanup();
    const r2 = await show(SECURE, { main: true });
    expect(r2.root.textContent).not.toContain('On the server');
    cleanup();
    // Null lists and an unknown state: its own text, no crash.
    const r3 = await show({ ...UNSIGNED, ds: null, steps: null, state: 'rolling' as 'unknown' }, { main: true });
    expect(r3.root.textContent).toContain('rolling');
  });
});
