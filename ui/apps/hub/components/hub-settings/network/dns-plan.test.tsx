/**
 * Plan 7b Task 7: a DNS plan (was web/dns.js render/load): the head with
 * "checked <short>" and Check again (data-dns-refresh → ?refresh=1),
 * loading and failure, and the main domain's read-only plan in
 * #dns-main-root (TestMainDomainRowReadOnly's gating: no Fix, no signing,
 * the server command as text, whatever the server's flags say).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { DNSPlan } from './dns-plan';
import { MainDNSSheet } from './main-dns-sheet';
import { MAIN, mockMainPlan, mockPlan, renderNetwork, serveNetwork } from './test-helpers';

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const NAME = 'team-b.example.org';

describe('a DNS plan', () => {
  it('check again sends refresh=1', async () => {
    const sent = serveNetwork({}, { impersonating: true });
    const { container } = renderNetwork(<DNSPlan target={{ name: NAME }} />);
    await screen.findByText('Loading the DNS plan…');
    await waitFor(() => expect(container.querySelector('[data-dns-item]')).not.toBeNull());
    expect(container.textContent).toContain(`DNS plan of ${NAME}`);
    // useHubTime().short in the session's zone (the fixture's is UTC).
    expect(container.textContent).toMatch(/checked 22 Dec( 2026)?, 10:52/);
    const reads = () => sent.filter((s) => s.method === 'GET' && s.path === `/api/domains/${NAME}/dns`);
    expect(reads().map((s) => s.query)).toEqual(['']);
    // Check again still works while impersonating (a read).
    const again = container.querySelector<HTMLButtonElement>('[data-dns-refresh]')!;
    expect(again.textContent).toContain('Check again');
    expect(again).not.toBeDisabled();
    await userEvent.click(again);
    await waitFor(() => expect(reads().map((s) => s.query)).toEqual(['', '?refresh=1']));
    await waitFor(() => expect(container.querySelector('[data-dns-item]')).not.toBeNull());
    await userEvent.click(container.querySelector<HTMLButtonElement>('[data-dns-refresh]')!);
    await waitFor(() => expect(reads().map((s) => s.query)).toEqual(['', '?refresh=1', '?refresh=1']));
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('check again keeps the plan and the focus while it reads; writes wait', async () => {
    let release: () => void = () => {};
    let n = 0;
    const sent = serveNetwork({
      [`GET /api/domains/${NAME}/dns`]: async () => {
        if (n++ > 0) await new Promise<void>((r) => (release = r));
        return json(mockPlan(NAME));
      },
    });
    const { container } = renderNetwork(<DNSPlan target={{ name: NAME }} />);
    await waitFor(() => expect(container.querySelector('[data-dns-item]')).not.toBeNull());
    const again = container.querySelector<HTMLButtonElement>('[data-dns-refresh]')!;
    const item = container.querySelector('[data-dns-item]')!;
    again.focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(sent.filter((s) => s.query === '?refresh=1')).toHaveLength(1));
    // The plan read before stays drawn, the focus stays, Fix and signing wait.
    expect(container.textContent).not.toContain('Loading the DNS plan…');
    expect(container.querySelector('[data-dns-item]')).toBe(item);
    expect(document.activeElement).toBe(again);
    expect(container.querySelector('[data-dns-fix="caa"]')).toBeDisabled();
    expect(container.querySelector('[data-dnssec-sign]')).toBeDisabled();
    release();
    await waitFor(() => expect(container.querySelector('[data-dns-fix="caa"]')).not.toBeDisabled());
    expect(container.querySelector('[data-dnssec-sign]')).not.toBeDisabled();
    expect(document.activeElement).toBe(again);
  });

  it('a failed read says so and can be tried again', async () => {
    let n = 0;
    serveNetwork({
      [`GET /api/domains/${NAME}/dns`]: () => (n++ === 0 ? json({ error: 'domains service unreachable' }, 502) : json(mockPlan(NAME))),
    });
    const { container } = renderNetwork(<DNSPlan target={{ name: NAME }} />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('domains service unreachable');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(container.querySelector('[data-dns-item]')).not.toBeNull());
  });

  it('the main plan is read-only with the server command', async () => {
    // The server even claims can_fix / can_sign: the main plan still never offers them.
    const plan = mockMainPlan({
      items: mockMainPlan().items!.map((i) => ({ ...i, can_fix: true })),
    });
    plan.dnssec = { ...plan.dnssec, state: 'unsigned', can_sign: true, provider_can_sign: true };
    const sent = serveNetwork({ 'GET /api/dns/main': () => json(plan) });
    renderNetwork(<MainDNSSheet open onOpenChange={() => {}} />);
    const sheet = await screen.findByRole('dialog', { name: `DNS plan of ${MAIN}` });
    expect(sheet.textContent).toContain('the main domain · read-only');
    const root = sheet.querySelector('#dns-main-root')!;
    await waitFor(() => expect(root.querySelector('[data-dns-item]')).not.toBeNull());
    expect(root.textContent).toContain(
      "Read-only: the main domain's records are set on the server with ./portcullis dns setup."
    );
    expect(root.querySelector('[data-dns-fix]')).toBeNull();
    expect(root.querySelector('[data-dnssec-sign]')).toBeNull();
    expect(sheet.querySelector('[data-dns-fix], [data-dnssec-sign]')).toBeNull();
    expect(root.querySelector('[data-dns-item^="caa:"]')!.textContent).toContain('On the server: ./portcullis dns setup');
    expect(root.querySelector('[data-dns-dnssec]')!.textContent).toContain('On the server: ./portcullis dns setup');
    expect(root.querySelector('[data-dns-refresh]')).not.toBeNull();
    expect(sent.filter((s) => s.path === '/api/dns/main')).toHaveLength(1);
    expect((await axe(sheet, AXE_RULES)).violations).toEqual([]);
  });
});
