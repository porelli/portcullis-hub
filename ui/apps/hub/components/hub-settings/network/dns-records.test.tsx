/**
 * Plan 7b Task 7: a plan's records (was web/dns.js itemRow and its Fix
 * click; TestDNSPanelAsset's Fix rule): data-dns-item per record, Fix
 * (data-dns-fix) only where the server says can_fix, values as text that
 * wraps, Fix posting one set and reading the plan again with ?refresh=1.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { DNSPlanItem } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { DNSPlan } from './dns-plan';
import { DNSRecords } from './dns-records';
import { mockItems, mockPlan, renderNetwork, serveNetwork, writes } from './test-helpers';

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const NAME = 'team-b.example.org';
const HOSTILE = '<img src=x onerror=alert(1)>';

/** The session loads first: wait for the records to be drawn. */
async function drawn(container: HTMLElement) {
  await waitFor(() => expect(container.querySelector('[data-dns-item]')).not.toBeNull());
}
async function empty(container: HTMLElement) {
  await waitFor(() => expect(container.textContent).toContain('No records in the plan.'));
}

describe('a plan’s records', () => {
  it('Fix only where the server says can_fix', async () => {
    serveNetwork();
    const { container } = renderNetwork(<DNSRecords name={NAME} items={mockItems(NAME)} main={false} onWritten={() => {}} />);
    await drawn(container);
    const rows = [...container.querySelectorAll('[data-dns-item]')];
    expect(rows.map((r) => r.getAttribute('data-dns-item'))).toEqual([
      `address:${NAME}:A`,
      `address:*.${NAME}:A`,
      `caa:${NAME}:CAA`,
      `nomail:${NAME}:TXT`,
    ]);
    const fixes = [...container.querySelectorAll('[data-dns-fix]')];
    expect(fixes.map((f) => f.getAttribute('data-dns-fix'))).toEqual(['caa', 'nomail']);
    expect(fixes[0]).toHaveAttribute('aria-label', 'Fix the caa records');
    expect(rows[2]!.querySelector('[data-dns-fix="caa"]')).not.toBeNull();
    // Status words with their steps; "—" for no live value.
    expect(rows[2]!.textContent).toContain('wrong');
    expect(within(rows[2] as HTMLElement).getByRole('listitem').textContent).toBe('The CAA record names another ACME account.');
    expect(rows[3]!.textContent).toContain('—');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // The server decides: wrong + auto but can_fix false → no Fix.
    const items = mockItems(NAME).map((i) => ({ ...i, can_fix: false }));
    const r2 = renderNetwork(<DNSRecords name={NAME} items={items} main={false} onWritten={() => {}} />);
    await drawn(r2.container);
    expect(r2.container.querySelectorAll('[data-dns-item]')).toHaveLength(4);
    expect(r2.container.querySelector('[data-dns-fix]')).toBeNull();
    cleanup();

    // can_fix on an ok/none item still shows Fix: never inferred from status or fix.
    const odd = [{ ...mockItems(NAME)[0]!, can_fix: true }];
    const r3 = renderNetwork(<DNSRecords name={NAME} items={odd} main={false} onWritten={() => {}} />);
    await drawn(r3.container);
    expect(r3.container.querySelectorAll('[data-dns-fix="address"]')).toHaveLength(1);
    cleanup();

    // The phone's record cards: the same hooks, "wanted / live", Fix full width.
    const r4 = renderNetwork(<DNSRecords name={NAME} items={mockItems(NAME)} main={false} compact onWritten={() => {}} />);
    await drawn(r4.container);
    expect(r4.container.querySelector('table')).toBeNull();
    expect(r4.container.querySelectorAll('[data-dns-item]')).toHaveLength(4);
    expect([...r4.container.querySelectorAll('[data-dns-fix]')].map((f) => f.getAttribute('data-dns-fix'))).toEqual(['caa', 'nomail']);
    expect(r4.container.querySelector('[data-dns-fix]')!.className).toMatch(/w-full/);
    expect(r4.container.textContent).toContain('wanted');
    expect(r4.container.textContent).toContain('live');
    expect((await axe(r4.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // Null lists and an empty plan; unknown enums as their own text.
    const r5 = renderNetwork(<DNSRecords name={NAME} items={null} main={false} onWritten={() => {}} />);
    await empty(r5.container);
    cleanup();
    // Values outside the enums, as the service may pass them through.
    const weird = [
      { ...mockItems(NAME)[0]!, want: null, live: null, steps: null, status: 'stale', severity: 'odd', fix: 'later' },
    ] as unknown as DNSPlanItem[];
    const r6 = renderNetwork(<DNSRecords name={NAME} items={weird} main={false} onWritten={() => {}} />);
    await drawn(r6.container);
    expect(r6.container.querySelector('[data-dns-item]')!.textContent).toContain('stale');
  });

  it('values, steps and errors render as text and wrap', async () => {
    const long = 'v=' + 'a'.repeat(253);
    const items = [
      {
        ...mockItems(NAME)[3]!,
        want: [long],
        live: [HOSTILE],
        steps: [HOSTILE],
      },
    ];
    const sent = serveNetwork({
      [`POST /api/domains/${NAME}/dns/apply`]: () => json({ error: `refused: ${HOSTILE}` }, 409),
    });
    const { container } = renderNetwork(<DNSRecords name={NAME} items={items} main={false} onWritten={() => {}} />);
    await drawn(container);
    expect(container.querySelector('img')).toBeNull();
    const codes = [...container.querySelectorAll('code')];
    const longCode = codes.find((c) => c.textContent === long)!;
    expect(long).toHaveLength(255);
    expect(longCode.className).toMatch(/overflow-wrap:anywhere/);
    expect(codes.some((c) => c.textContent === HOSTILE)).toBe(true);
    expect(screen.getByRole('listitem').textContent).toBe(HOSTILE);
    // A refusal shows under the row, as text.
    await userEvent.click(container.querySelector<HTMLButtonElement>('[data-dns-fix="nomail"]')!);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(`refused: ${HOSTILE}`);
    expect(alert.className).toMatch(/overflow-wrap:anywhere/);
    expect(container.querySelector('img')).toBeNull();
    expect(writes(sent)).toHaveLength(1);
  });

  it('Fix posts one set, then refreshes; a second click sends nothing', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const sent = serveNetwork({
      [`POST /api/domains/${NAME}/dns/apply`]: async () => {
        await gate;
        return json({}, 202);
      },
    });
    const { container, client } = renderNetwork(<DNSPlan target={{ name: NAME }} />);
    const inv = vi.spyOn(client, 'invalidateQueries');
    const fix = await waitFor(() => {
      const b = container.querySelector<HTMLButtonElement>('[data-dns-fix="caa"]');
      expect(b).not.toBeNull();
      return b!;
    });
    await userEvent.click(fix);
    await waitFor(() => expect(fix).toBeDisabled());
    await userEvent.click(fix);
    expect(writes(sent)).toEqual([{ method: 'POST', path: `/api/domains/${NAME}/dns/apply`, query: '', body: { sets: ['caa'] } }]);
    release();
    await screen.findByText(`Writing the caa records of ${NAME}.`);
    await waitFor(() =>
      expect(sent.some((s) => s.method === 'GET' && s.path === `/api/domains/${NAME}/dns` && s.query === '?refresh=1')).toBe(true)
    );
    // The rest of the Network reads are invalidated: the domains list too (no
    // component here observes it since final review M2, so it isn't read again).
    await waitFor(() =>
      expect(inv.mock.calls.some((c) => JSON.stringify(c[0]?.queryKey ?? []).startsWith('["domains"'))).toBe(true)
    );
    // The plan is read once more, with refresh: no extra GET of the old key.
    await new Promise((r) => setTimeout(r, 30));
    expect(sent.filter((s) => s.method === 'GET' && s.path === `/api/domains/${NAME}/dns`).map((s) => s.query)).toEqual(['', '?refresh=1']);
    // The Fix button stays mounted (the plan stays drawn while it reads).
    expect(fix.isConnected).toBe(true);
    expect(writes(sent)).toHaveLength(1);
  });

  it('impersonation disables Fix', async () => {
    const sent = serveNetwork({}, { impersonating: true });
    const { container } = renderNetwork(<DNSRecords name={NAME} items={mockItems(NAME)} main={false} onWritten={() => {}} />);
    await drawn(container);
    await waitFor(() => expect(container.querySelector<HTMLButtonElement>('[data-dns-fix="caa"]')).toBeDisabled());
    const fix = container.querySelector<HTMLButtonElement>('[data-dns-fix="caa"]')!;
    expect(fix).toHaveAttribute('title', READ_ONLY_REASON);
    await userEvent.click(fix);
    expect(writes(sent)).toEqual([]);
  });

  it('the main plan shows the server command, never Fix', async () => {
    serveNetwork();
    const items = mockItems('example.org').map((i) => ({ ...i, can_fix: true }));
    items.push({ ...items[3]!, set: 'mail', type: 'MX', name: 'example.org' });
    const { container } = renderNetwork(<DNSRecords name="example.org" items={items} main onWritten={() => {}} />);
    await drawn(container);
    expect(container.querySelector('[data-dns-fix]')).toBeNull();
    const rows = [...container.querySelectorAll('[data-dns-item]')];
    expect(rows[0]!.textContent).not.toContain('On the server');
    expect(rows[2]!.textContent).toContain('On the server: ./portcullis dns setup');
    expect(rows[4]!.textContent).toContain('On the server: ./portcullis dns setup --only mail');
    expect(mockPlan('x').items).toHaveLength(4);
  });
});
