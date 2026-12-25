/**
 * Plan 7b Task 8: Settings → Network → Local networks (was web/folders.js
 * 667–736): the CIDR list in #ln-text, the server's per-line notes (no
 * client cidrNote), Save / Reset to defaults and the result line. Review
 * Focus 4: a stale /check answer never enables Save, and a refused Save
 * keeps the text.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { LocalNetNote, LocalNetworksView } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { NAV_COUNTS_KEY } from '../../../lib/nav/queries';
import { LocalNetsCard } from './localnets-card';
import { renderNetwork, serveNetwork, writes, type Sent } from './test-helpers';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/settings',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const DEFAULTS = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7', '100.64.0.0/10'];
/** The mockup's own list. */
const OWN = ['192.168.1.0/24', '10.8.0.0/24', 'fd00:1::/64', '100.64.0.0/10'];
/** The mockup's edited lines, with R10's broad example (10.0.0.0/6 has host bits). */
const EDITED = ['192.168.1.0/24', '10.8.0.0/24', '8.0.0.0/6', '192.168.1.0/33'];

const BROAD: LocalNetNote = {
  index: 2,
  line: '8.0.0.0/6',
  code: 'broad',
  severity: 'warn',
  text: 'broader than /8: a large share of the internet counts as local',
};
const BAD: LocalNetNote = { index: 3, line: '192.168.1.0/33', code: 'invalid', severity: 'bad', text: 'not an IPv4 CIDR' };
const EMPTY: LocalNetNote = {
  index: -1,
  line: '',
  code: 'empty',
  severity: 'warn',
  text: 'Empty: only loopback (127.0.0.0/8, ::1) counts as local.',
};
const LOOPBACK: LocalNetNote = {
  index: 4,
  line: '127.0.0.0/8',
  code: 'loopback',
  severity: 'warn',
  text: 'loopback always counts as local: this line adds nothing',
};

const view = (o: Partial<LocalNetworksView> = {}): LocalNetworksView => ({
  networks: OWN,
  default: false,
  notes: [],
  ...o,
});

const textarea = async () => (await screen.findByRole('textbox', { name: 'Local networks' })) as HTMLTextAreaElement;
const notesBox = () => document.querySelector<HTMLElement>('[data-ln-notes]')!;
const noteItems = () => [...notesBox().querySelectorAll('li')];
const words = () => document.querySelector('[data-card-changes]')!.textContent;
const save = () => document.querySelector<HTMLButtonElement>('button[data-ln-save]')!;
const reset = () => document.querySelector<HTMLButtonElement>('button[data-ln-reset]')!;
const result = () => document.querySelector<HTMLElement>('[data-ln-result]')!;
const checks = (sent: Sent[]) => sent.filter((s) => s.path === '/api/settings/local-networks/check');
const puts = (sent: Sent[]) => sent.filter((s) => s.method === 'PUT');

describe('LocalNetsCard', () => {
  it('notes from the server, broad ones marked', async () => {
    const sent = serveNetwork({
      'GET /api/settings/local-networks': () => json(view({ networks: [...OWN, '127.0.0.0/8'], notes: [LOOPBACK] })),
      'POST /api/settings/local-networks/check': async (req) => {
        const b = (await req.json()) as { networks: string[] };
        if (b.networks.length === 0) return json({ notes: [EMPTY] });
        return json({ notes: [BROAD, BAD] });
      },
    });
    const { container } = renderNetwork(<LocalNetsCard />);
    const ta = await textarea();
    expect(ta.id).toBe('ln-text');
    expect(ta.hasAttribute('data-ln-text')).toBe(true);
    expect(ta.getAttribute('spellcheck')).toBe('false');
    expect(ta.rows).toBe(4);
    expect(ta.value).toBe([...OWN, '127.0.0.0/8'].join('\n'));
    expect(document.getElementById('localnets')).not.toBeNull();
    expect(container.textContent).toContain(
      'One CIDR per line, at most 64. Your own list (not the defaults). Loopback always counts as local.'
    );
    expect(container.textContent).toContain('Each worker server has its own list (Settings → Servers).');

    // Clean: the view's own notes; nothing is checked.
    expect(noteItems().map((li) => li.textContent)).toEqual([
      '127.0.0.0/8: loopback always counts as local: this line adds nothing',
    ]);
    expect(words()).toBe('No changes');
    expect(save()).toBeDisabled();
    expect(checks(sent)).toHaveLength(0);

    // Edited: the newest check's notes, as the server sent them.
    fireEvent.change(ta, { target: { value: EDITED.join('\n') } });
    await waitFor(() => expect(noteItems()).toHaveLength(2));
    expect(checks(sent)[0]!.body).toEqual({ networks: EDITED });
    const [broad, bad] = noteItems();
    expect(broad!.textContent).toBe('8.0.0.0/6: broader than /8: a large share of the internet counts as local');
    expect(broad!.hasAttribute('data-ln-broad')).toBe(true);
    expect(broad!.querySelector('code')!.textContent).toBe('8.0.0.0/6');
    expect(broad!.querySelector('svg')).not.toBeNull();
    expect(bad!.textContent).toBe('192.168.1.0/33: not an IPv4 CIDR');
    expect(bad!.hasAttribute('data-ln-broad')).toBe(false);
    expect(bad!.className).toContain('text-danger-text');
    expect(broad!.className).not.toContain('text-danger-text');
    expect(words()).toBe('Fix the line marked in red first');
    expect(save()).toBeDisabled();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // A list-wide note has no line.
    fireEvent.change(ta, { target: { value: '' } });
    await waitFor(() => expect(noteItems().map((li) => li.textContent)).toEqual([EMPTY.text]));
    expect(noteItems()[0]!.querySelector('code')).toBeNull();
    expect(words()).toBe('1 change');
    expect(save()).toBeEnabled();
    expect(writes(sent).filter((s) => s.method === 'PUT')).toHaveLength(0);
  });

  it('a stale check never enables Save', async () => {
    // Each check waits for the test to answer it, in the order the test picks.
    const pending: Array<{ lines: string[]; answer: (notes: LocalNetNote[]) => void }> = [];
    const sent = serveNetwork({
      'GET /api/settings/local-networks': () => json(view()),
      'POST /api/settings/local-networks/check': async (req) => {
        const b = (await req.json()) as { networks: string[] };
        return new Promise<Response>((resolve) => {
          pending.push({ lines: b.networks, answer: (notes) => resolve(json({ notes })) });
        });
      },
    });
    renderNetwork(<LocalNetsCard />);
    const ta = await textarea();

    // First edit: a bad line. Its answer is held back.
    fireEvent.change(ta, { target: { value: EDITED.join('\n') } });
    await waitFor(() => expect(pending).toHaveLength(1));
    expect(save()).toBeDisabled(); // pending
    // Second edit: the bad line fixed. Its answer is held back too.
    fireEvent.change(ta, { target: { value: EDITED.slice(0, 3).join('\n') } });
    await waitFor(() => expect(pending).toHaveLength(2));
    expect(pending[1]!.lines).toEqual(EDITED.slice(0, 3));

    // The older answer arrives first while the newest is pending: dropped, Save stays off.
    pending[0]!.answer([]);
    await new Promise((r) => setTimeout(r, 50));
    expect(save()).toBeDisabled();

    // The newest answer: one broad line, nothing bad: Save on.
    pending[1]!.answer([BROAD]);
    await waitFor(() => expect(save()).toBeEnabled());
    expect(noteItems().map((li) => li.textContent)).toEqual([`${BROAD.line}: ${BROAD.text}`]);
    expect(words()).toBe('1 change');

    // Third edit: answered late with a bad note, after a newer clean one: Save stays on.
    fireEvent.change(ta, { target: { value: EDITED.join('\n') } });
    await waitFor(() => expect(pending).toHaveLength(3));
    fireEvent.change(ta, { target: { value: EDITED.slice(0, 2).join('\n') } });
    await waitFor(() => expect(pending).toHaveLength(4));
    pending[3]!.answer([]);
    await waitFor(() => expect(save()).toBeEnabled());
    pending[2]!.answer([BROAD, BAD]);
    await new Promise((r) => setTimeout(r, 50));
    expect(save()).toBeEnabled();
    expect(noteItems()).toHaveLength(0);
    expect(words()).toBe('1 change');
    expect(checks(sent)).toHaveLength(4);
  });

  it('save and reset send the right bodies and say so', async () => {
    let stored: LocalNetworksView = view();
    let refuse = false;
    const sent = serveNetwork({
      'GET /api/settings/local-networks': () => json(stored),
      'POST /api/settings/local-networks/check': () => json({ notes: [] }),
      'PUT /api/settings/local-networks': async (req) => {
        const b = (await req.json()) as { networks: string[] | null };
        if (refuse) return json({ error: 'local networks: 10.9.0.0/16: listed twice' }, 400);
        stored = b.networks === null ? view({ networks: DEFAULTS, default: true }) : view({ networks: b.networks });
        return json(stored);
      },
    });
    const { client } = renderNetwork(<LocalNetsCard />);
    const inv = vi.spyOn(client, 'invalidateQueries');
    const ta = await textarea();

    // Save: lines trimmed, empty lines dropped (as the old UI sent them).
    fireEvent.change(ta, { target: { value: ' 192.168.1.0/24 \n\n10.9.0.0/16\n' } });
    await waitFor(() => expect(save()).toBeEnabled());
    await userEvent.click(save());
    await waitFor(() => expect(result().textContent).toBe('Saved. The doctor uses these from its next run.'));
    expect(puts(sent).map((s) => s.body)).toEqual([{ networks: ['192.168.1.0/24', '10.9.0.0/16'] }]);
    expect(ta.value).toBe('192.168.1.0/24\n10.9.0.0/16');
    expect(words()).toBe('No changes');
    const keys = () => inv.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey));
    expect(keys()).toEqual(
      expect.arrayContaining([
        JSON.stringify(['local-networks']),
        JSON.stringify(['doctor']),
        JSON.stringify(NAV_COUNTS_KEY),
      ])
    );

    // A refused Save keeps the text and says why, in the result line.
    refuse = true;
    inv.mockClear();
    fireEvent.change(ta, { target: { value: '10.9.0.0/16\n10.9.0.0/16' } });
    await waitFor(() => expect(save()).toBeEnabled());
    await userEvent.click(save());
    const alert = await waitFor(() => {
      const a = result().querySelector('[role="alert"]');
      expect(a).not.toBeNull();
      return a!;
    });
    expect(alert.textContent).toContain('listed twice');
    expect(ta.value).toBe('10.9.0.0/16\n10.9.0.0/16');
    expect(words()).toBe('1 change');
    await waitFor(() => expect(keys()).toEqual(expect.arrayContaining([JSON.stringify(['doctor'])])));

    // Reset asks nothing, PUTs null and says so; then it is off on the defaults.
    refuse = false;
    expect(reset()).toBeEnabled();
    await userEvent.click(reset());
    await waitFor(() =>
      expect(result().textContent).toBe('Back to the defaults. The doctor uses these from its next run.')
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(puts(sent).map((s) => s.body)[2]).toEqual({ networks: null });
    expect(ta.value).toBe(DEFAULTS.join('\n'));
    await waitFor(() => expect(reset()).toBeDisabled());
    expect(document.body.textContent).toContain('One CIDR per line, at most 64. These are the defaults.');
  });

  it('a failed check shows its error, not the stored notes; Save stays on (R22)', async () => {
    let status = 400;
    const sent = serveNetwork({
      'GET /api/settings/local-networks': () => json(view({ networks: [...OWN, '127.0.0.0/8'], notes: [LOOPBACK] })),
      'POST /api/settings/local-networks/check': () =>
        status === 200 ? json({ notes: [BROAD] }) : json({ error: 'local networks: at most 256 lines.' }, status),
    });
    renderNetwork(<LocalNetsCard />);
    const ta = await textarea();
    expect(noteItems()).toHaveLength(1);
    const errLine = () => notesBox().querySelector('[data-ln-check-error]');

    fireEvent.change(ta, { target: { value: EDITED.join('\n') } });
    await waitFor(() => expect(errLine()).not.toBeNull());
    expect(errLine()!.textContent).toBe(
      "The lines couldn't be checked: local networks: at most 256 lines. Save checks them."
    );
    expect(noteItems()).toHaveLength(0);
    expect(save()).toBeEnabled();

    // A 5xx says so too.
    status = 502;
    fireEvent.change(ta, { target: { value: EDITED.slice(0, 2).join('\n') } });
    await waitFor(() => expect(checks(sent)).toHaveLength(2));
    await waitFor(() => expect(errLine()).not.toBeNull());
    expect(noteItems()).toHaveLength(0);
    expect(save()).toBeEnabled();

    // A good answer replaces the error line with its notes.
    status = 200;
    fireEvent.change(ta, { target: { value: EDITED.slice(0, 3).join('\n') } });
    await waitFor(() => expect(noteItems().map((li) => li.textContent)).toEqual([`${BROAD.line}: ${BROAD.text}`]));
    expect(errLine()).toBeNull();
  });

  it('while impersonating: the stored notes, no check, Save and Reset off', async () => {
    const sent = serveNetwork(
      {
        'GET /api/settings/local-networks': () => json(view({ networks: [...OWN, '127.0.0.0/8'], notes: [LOOPBACK] })),
        'POST /api/settings/local-networks/check': () => json({ error: 'read-only while impersonating' }, 403),
      },
      { impersonating: true }
    );
    renderNetwork(<LocalNetsCard />);
    const ta = await textarea();
    fireEvent.change(ta, { target: { value: EDITED.join('\n') } });
    await new Promise((r) => setTimeout(r, 450));
    expect(checks(sent)).toHaveLength(0);
    expect(noteItems().map((li) => li.textContent)).toEqual([`${LOOPBACK.line}: ${LOOPBACK.text}`]);
    expect(notesBox().querySelector('[role="alert"]')).toBeNull();
    expect(save()).toBeDisabled();
    expect(save().title).toBe(READ_ONLY_REASON);
    expect(reset()).toBeDisabled();
    expect(reset().title).toBe(READ_ONLY_REASON);
    expect(writes(sent)).toHaveLength(0);
  });
});
