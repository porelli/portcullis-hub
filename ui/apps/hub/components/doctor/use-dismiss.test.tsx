import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { InstanceView } from '@portcullis/api';
import DoctorRoute from '../../app/doctor/page';
import { AXE_RULES } from '../../test/test-render';
import { renderPage } from '../../test/instance-render';
import { json } from '../../../../packages/ui/test/session-fixture';
import { NOW, report, serveDoctor } from './test-fixtures';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/doctor',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const root = () => document.querySelector<HTMLElement>('#doctor-root')!;
const loaded = () => waitFor(() => expect(root().querySelector('[data-dr-last]')).toBeTruthy());

const BODY =
  "Only do this once mark's account was deactivated or deleted in Gitea: otherwise they keep their access to it. The finding goes away; it isn't muted, so it can't come back for the same account.";

describe('useDismiss', () => {
  it('styled confirm, Cancel focused, posts user and companion', async () => {
    const native = vi.fn(() => true);
    vi.stubGlobal('confirm', native);
    const sent: unknown[] = [];
    let status = 500;
    let reads = 0;
    serveDoctor(report(), {
      'GET /api/doctor': () => {
        reads++;
        return json(report());
      },
      'GET /api/instances': () => json([{ id: 'gitea', name: 'Gitea', template: 'gitea' } as InstanceView]),
      'POST /api/instances/gitea/ai/dismiss': async (req) => {
        sent.push(await req.json());
        return status === 200 ? json({ ok: true }) : json({ error: 'gitea is not running' }, status);
      },
    });
    renderPage(<DoctorRoute />);
    await loaded();
    const btn = root().querySelector<HTMLElement>('[data-dr-dismiss]')!;
    await waitFor(() => expect(btn).toBeEnabled());

    // Cancel: nothing sent.
    await userEvent.click(btn);
    let dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Dismiss mark?' })).toBeTruthy();
    expect(dialog).toHaveTextContent(BODY);
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    const ok = within(dialog).getByRole('button', { name: 'Dismiss mark' });
    expect(ok.className).toContain('bg-danger');
    expect((await axe(document.body, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent).toEqual([]);

    // A refusal shows in the dialog, which stays open.
    await userEvent.click(btn);
    dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Dismiss mark' }));
    await waitFor(() => expect(dialog).toHaveTextContent('gitea is not running'));
    expect(sent).toEqual([{ user: 'mark', companion: 'gitea-ai' }]);

    // Approved: the user and companion are posted, the dialog closes, the report is read again.
    status = 200;
    const n = reads;
    await userEvent.click(within(dialog).getByRole('button', { name: 'Dismiss mark' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({ user: 'mark', companion: 'gitea-ai' });
    await waitFor(() => expect(reads).toBeGreaterThan(n));
    expect(native).not.toHaveBeenCalled();
  });
});
