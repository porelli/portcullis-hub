import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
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
const card = (fp: string) => root().querySelector<HTMLElement>(`[data-dr-fp="${fp}"]`)!;
const panelOf = (fp: string) => card(fp).querySelector<HTMLElement>('[data-dr-panel]')!;
const loaded = () => waitFor(() => expect(root().querySelector('[data-dr-last]')).toBeTruthy());

function serve(status: (fp: string) => number) {
  const sent: { key: string; body: unknown }[] = [];
  let reads = 0;
  const write = (fp: string) => async (req: Request) => {
    const text = await req.text();
    sent.push({ key: `${req.method} ${new URL(req.url).pathname}`, body: text ? JSON.parse(text) : undefined });
    const s = status(fp);
    return s === 204 ? new Response(null, { status: 204 }) : json({ error: 'the finding changed' }, s);
  };
  serveDoctor(report(), {
    'GET /api/doctor': () => {
      reads++;
      return json(report());
    },
    'POST /api/doctor/findings/fp-backup/mute': write('fp-backup'),
    'POST /api/doctor/findings/fp-hostnet/mute': write('fp-hostnet'),
    'DELETE /api/doctor/findings/fp-ha/mute': write('fp-ha'),
  });
  return { sent, reads: () => reads };
}

describe('<MutePanel>', () => {
  it('reason required, posts reason and token, 409 words', async () => {
    const s = serve((fp) => (fp === 'fp-hostnet' ? 409 : 204));
    const { container } = renderPage(<DoctorRoute />);
    await loaded();
    const mute = card('fp-backup').querySelector<HTMLElement>('[data-dr-mute]')!;
    await userEvent.click(mute);
    const p = panelOf('fp-backup');
    expect(p.dataset.drOpen).toBe('mute');
    expect(mute.getAttribute('aria-expanded')).toBe('true');
    expect(within(p).getByRole('heading', { name: 'Mute this finding' })).toBeTruthy();
    const reason = within(p).getByLabelText('Why mute it?') as HTMLInputElement;
    expect(reason.dataset.drReason).toBe('');
    expect(reason.maxLength).toBe(200);
    expect(reason.placeholder).toBe('known, handled by the firewall');
    expect(document.activeElement).toBe(reason);
    expect(p).toHaveTextContent(
      'A muted finding comes back by itself when what produced it changes. Everyone with Hub access sees who muted it and why.'
    );
    const go = p.querySelector<HTMLElement>('[data-dr-mute-go]')!;
    expect(go).toHaveTextContent('Mute');
    expect(within(p).getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // An empty reason: "Give a reason.", nothing sent.
    await userEvent.type(reason, '   ');
    await userEvent.click(go);
    expect(within(p).getByRole('alert')).toHaveTextContent('Give a reason.');
    expect(s.sent).toEqual([]);

    // Enter submits the reason and the card's token; the panel closes and the report is read again.
    const n = s.reads();
    await userEvent.clear(reason);
    await userEvent.type(reason, 'known, handled by the firewall{Enter}');
    await waitFor(() => expect(panelOf('fp-backup').hasAttribute('data-dr-open')).toBe(false));
    expect(s.sent).toEqual([
      {
        key: 'POST /api/doctor/findings/fp-backup/mute',
        body: { reason: 'known, handled by the firewall', token: 'tok-backup' },
      },
    ]);
    await waitFor(() => expect(s.reads()).toBeGreaterThan(n));

    // A 409: the finding changed since it was shown; Run the doctor again.
    await userEvent.click(card('fp-hostnet').querySelector<HTMLElement>('[data-dr-mute]')!);
    const h = panelOf('fp-hostnet');
    await userEvent.type(within(h).getByLabelText('Why mute it?'), 'lab only');
    await userEvent.click(h.querySelector<HTMLElement>('[data-dr-mute-go]')!);
    await waitFor(() =>
      expect(within(h).getByRole('alert')).toHaveTextContent(
        "This finding changed since you opened it (its severity rose). It wasn't muted."
      )
    );
    expect(s.sent[1]!.body).toEqual({ reason: 'lab only', token: 'tok-hostnet' });
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    const m = s.reads();
    await userEvent.click(h.querySelector<HTMLElement>('[data-dr-reload]')!);
    await waitFor(() => expect(s.reads()).toBeGreaterThan(m));
    expect(panelOf('fp-hostnet').hasAttribute('data-dr-open')).toBe(false);

    // Cancel closes it.
    await userEvent.click(card('fp-backup').querySelector<HTMLElement>('[data-dr-mute]')!);
    await userEvent.click(within(panelOf('fp-backup')).getByRole('button', { name: 'Cancel' }));
    expect(panelOf('fp-backup').hasAttribute('data-dr-open')).toBe(false);
  });

  it('unmute deletes', async () => {
    let status = 204;
    const s = serve(() => status);
    // The first DELETE is held: Unmute is off meanwhile, a double click sends one.
    let release: () => void = () => {};
    const realFetch = globalThis.fetch as unknown as (req: Request) => Promise<Response>;
    let held = true;
    vi.stubGlobal('fetch', (req: Request) =>
      req.method === 'DELETE' && held
        ? new Promise<Response>((res) => {
            held = false;
            release = () => res(realFetch(req));
          })
        : realFetch(req)
    );
    const { container } = renderPage(<DoctorRoute />);
    await loaded();
    const n = s.reads();
    const unmute = card('fp-ha').querySelector<HTMLButtonElement>('[data-dr-unmute]')!;
    await waitFor(() => expect(unmute).toBeEnabled());
    await userEvent.dblClick(unmute);
    await waitFor(() => expect(card('fp-ha').querySelector('[data-dr-unmute]')).toBeDisabled());
    await act(async () => release());
    await waitFor(() => expect(s.sent).toEqual([{ key: 'DELETE /api/doctor/findings/fp-ha/mute', body: undefined }]));
    await waitFor(() => expect(s.reads()).toBeGreaterThan(n));
    await waitFor(() => expect(card('fp-ha').querySelector('[data-dr-unmute]')).toBeEnabled());
    // A refusal shows in the card.
    status = 500;
    await userEvent.click(card('fp-ha').querySelector<HTMLElement>('[data-dr-unmute]')!);
    await waitFor(() => expect(within(card('fp-ha')).getByRole('alert')).toHaveTextContent('the finding changed'));
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
