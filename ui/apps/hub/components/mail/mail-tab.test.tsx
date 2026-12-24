import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { MailProviderGetView } from '@portcullis/api';
import { FreshAuthError, cancelFreshAuth, freshAuth } from '@portcullis/ui';
import { MailTab } from './mail-tab';
import { AXE_RULES, recordFor, stubWide, type Sent } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { json } from '../../../../packages/ui/test/session-fixture';
import type { Route } from '../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

vi.mock('@portcullis/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@portcullis/ui')>()),
  freshAuth: vi.fn(),
  cancelFreshAuth: vi.fn(),
}));

const freshAuthMock = vi.mocked(freshAuth);
const cancelMock = vi.mocked(cancelFreshAuth);

const ID = 'stalwart';
const PATH = `/api/instances/${ID}/mail-provider`;
const FRESH_AUTH = {
  authorize_url: 'https://sso.example.test/realms/portcullis/protocol/openid-connect/auth',
  client_id: 'hub-fresh-auth',
  redirect_uri: 'https://hub.example.test/',
};
const PROOF = { code: 'the-code', code_verifier: 'the-verifier', nonce: 'the-nonce' };
const WARNING = "Mailboxes live in this instance's volumes: back it up before an update.";
const PROVIDER = { name: 'Stalwart', version: '0.13.2', checks: ['smtp', 'imap', 'jmap', 'dkim'] };

/** The mockup's wired Stalwart. */
function view(o: Partial<MailProviderGetView> = {}): MailProviderGetView {
  return {
    wired: true,
    mode: 'wired · 3 domains',
    provider: PROVIDER,
    void: null,
    held: null,
    refused_because: [],
    warning: WARNING,
    admin_view: true,
    label: 'Stalwart',
    fresh_auth: FRESH_AUTH,
    ...o,
  };
}
const unwired = (o: Partial<MailProviderGetView> = {}) =>
  view({ wired: false, mode: '', admin_view: false, provider: null, ...o });

const accepted = (op: string, opId: string) => ({
  op_id: opId,
  op,
  instance: ID,
  poll: `/api/instances/${ID}/op?op_id=${opId}`,
  warning: WARNING,
});

function serve(v: MailProviderGetView | (() => Response), routes: Record<string, Route> = {}): Sent[] {
  return servePage({
    routes: {
      [`GET ${PATH}`]: typeof v === 'function' ? v : () => json(v),
      [`GET /api/instances/${ID}/op`]: () => json(recordFor(ID, 'op-void', 'mail.void')),
      ...routes,
    },
  });
}

const q = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const act = (a: string) => q<HTMLButtonElement>(`[data-mailp-act="${a}"]`);
const writes = (sent: Sent[]) => sent.filter((s) => s.method !== 'GET');
const reads = (sent: Sent[]) => sent.filter((s) => s.method === 'GET' && s.path === PATH).length;
async function shown() {
  return waitFor(() => {
    const t = q('[data-mail-tab]');
    if (!t) throw new Error('no tab');
    return t;
  });
}

beforeEach(() => {
  stubWide(true);
  freshAuthMock.mockReset();
  cancelMock.mockReset();
  freshAuthMock.mockResolvedValue({ kind: 'proof', proof: PROOF });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('<MailTab>', () => {
  it('wired: status, admin view card, drain and Unwire…', async () => {
    serve(view());
    const { container } = renderPage(<MailTab id={ID} />);
    const tab = await shown();
    expect(q('[data-mail-warning]')).toHaveTextContent(WARNING);
    expect(q('[data-mail-mode]')).toHaveTextContent('wired · 3 domains');
    expect(q('[data-mail-provider-info]')!.textContent).toBe('Stalwart 0.13.2 · checks: smtp, imap, jmap, dkim');
    expect(within(tab).getByRole('heading', { name: 'Status' })).toBeTruthy();
    // The admin view card (Task 2's), with the provider's label.
    expect(q('[data-mail-admin-view-open]')).toHaveTextContent("Open Stalwart's admin (read-only)");
    // Wired and not held: no wire form, no void, no held note, no refusals.
    expect(q('[data-mail-wire-form]')).toBeNull();
    expect(q('[data-mail-void]')).toBeNull();
    expect(q('[data-mail-held]')).toBeNull();
    expect(q('[data-mail-refused]')).toBeNull();
    // Stop using it: Drain first (checked) with its hint, and the red Unwire….
    expect(within(tab).getByRole('heading', { name: 'Stop using it as the mail server' })).toBeTruthy();
    const drain = q<HTMLInputElement>('[data-mail-drain]')!;
    expect(drain.checked).toBe(true);
    expect(screen.getByLabelText(/Drain first/)).toBe(drain);
    expect(drain.closest('label')).toHaveTextContent('Senders keep delivering until every domain is off.');
    expect(act('unwire')).toHaveTextContent('Unwire…');
    expect(act('unwire')!.className).toContain('text-danger-text');
    // The wire form's status lives in the wire form only.
    expect(q('[data-mailp-status]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('void: Retry posts and opens the sheet', async () => {
    const sent = serve(
      view({ void: { reason: 'restore of stalwart', since: '2026-12-21T18:10:00', error: "the provider didn't answer" } }),
      { 'POST /api/mail/provider/retry-void': () => json(accepted('mail.void', 'op-void'), 202) }
    );
    const { container } = renderPage(<MailTab id={ID} />);
    const tab = await shown();
    const box = q('[data-mail-void]')!;
    // First in the tab (drawn under the tab bar), before the warning.
    expect(tab.firstElementChild).toBe(box);
    expect(q('[data-mail-void-text]')!.textContent).toBe(
      "A void of every mail password is owed (restore of stalwart, since 21 Dec 2026, 18:10): the provider didn't answer."
    );
    expect(act('retry-void')).toHaveTextContent('Retry');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(act('retry-void')!);
    await waitFor(() =>
      expect(writes(sent)).toEqual([{ method: 'POST', path: '/api/mail/provider/retry-void', query: '', body: {} }])
    );
    // The progress sheet opens on the retry's op, and the tab is read again.
    await waitFor(() =>
      expect(sent.some((s) => s.path === `/api/instances/${ID}/op` && s.query.includes('op_id=op-void'))).toBe(true)
    );
    expect(await screen.findByText('Retrying the void…')).toBeTruthy();
    await waitFor(() => expect(reads(sent)).toBeGreaterThan(1));
  });

  it('void: Retry is disabled while its POST runs (one POST)', async () => {
    let answer: () => void = () => {};
    const pending = new Promise<void>((r) => {
      answer = r;
    });
    const sent = serve(view({ void: { reason: 'restore of stalwart', since: '2026-12-21T18:10:00', error: '' } }), {
      'POST /api/mail/provider/retry-void': async () => {
        await pending;
        return json(accepted('mail.void', 'op-void'), 202);
      },
    });
    renderPage(<MailTab id={ID} />);
    await shown();
    fireEvent.click(act('retry-void')!);
    await waitFor(() => expect(writes(sent).length).toBe(1));
    expect(act('retry-void')).toBeDisabled();
    fireEvent.click(act('retry-void')!);
    answer();
    await waitFor(() => expect(act('retry-void')).not.toBeDisabled());
    expect(writes(sent).length).toBe(1);
  });

  it('void: a refused Retry is said in the void box', async () => {
    serve(view({ void: { reason: 'restore of stalwart', since: '2026-12-21T18:10:00', error: '' } }), {
      'POST /api/mail/provider/retry-void': () => json({ error: 'no void is owed' }, 409),
    });
    const { container } = renderPage(<MailTab id={ID} />);
    await shown();
    await userEvent.click(act('retry-void')!);
    const alert = await waitFor(() => {
      const a = q('[data-mail-void] [role="alert"]');
      if (!a) throw new Error('no alert');
      return a;
    });
    expect(alert).toHaveTextContent('no void is owed');
    expect(q('[data-mail-void-error]')).toBe(alert);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('held: reason, warning, Confirm the updated template', async () => {
    serve(
      view({
        held: { reason: "The template's mail block changed in the update to 0.13.3", since: '2026-12-21T18:10:00Z' },
        hold_warning: 'Until you confirm it, the update is held.',
        block_hash: 'hash-1',
      })
    );
    const { container } = renderPage(<MailTab id={ID} />);
    await shown();
    const held = q('[data-mail-held]')!;
    expect(q('[data-mail-held-reason]')!.textContent).toBe("The template's mail block changed in the update to 0.13.3.");
    expect(q('[data-mail-hold-warning]')!.textContent).toBe('Until you confirm it, the update is held.');
    expect(held).toHaveTextContent(
      "The template's mail block changed in the update to 0.13.3. Until you confirm it, the update is held."
    );
    // Held: the wire form re-confirms.
    expect(q('[data-mail-wire-form]')).toBeTruthy();
    expect(act('wire')).toHaveTextContent('Confirm the updated template');
    expect(screen.getByRole('heading', { name: 'Confirm the updated template' })).toBeTruthy();
    expect(screen.getByLabelText(`Type the instance id ${ID} to confirm`)).toBe(q('#mailp-confirm'));
    expect(q('[data-mail-wire-form]')).toHaveTextContent('A fresh sign-in with your security key follows.');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('refused: list, no wire form', async () => {
    const refusals = [
      'Another mail server is wired: switch from Settings → Mail instead.',
      'mailcow is this server\'s mail server: use Switch… in Settings → Mail.',
    ];
    serve(unwired({ refused_because: refusals }));
    const { container } = renderPage(<MailTab id={ID} />);
    await shown();
    expect(q('[data-mail-mode]')).toHaveTextContent("not this server's mail server");
    expect(q('[data-mail-provider-info]')!.textContent).toBe('—');
    const list = q('[data-mail-refused]')!;
    expect([...list.querySelectorAll('li')].map((li) => li.textContent)).toEqual(refusals);
    // An inline alert, next to what it concerns.
    expect(list.closest('[role="alert"]')).toBeTruthy();
    expect(q('[data-mail-wire-form]')).toBeNull();
    expect(q('#mailp-confirm')).toBeNull();
    expect(act('wire')).toBeNull();
    // Not wired: no admin view, no unwire.
    expect(q('[data-mail-admin-view]')).toBeNull();
    expect(act('unwire')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('wire: exact id, then freshAuth in the click, then PUT with block_hash and proof', async () => {
    let n = 0;
    const sent = serve(() => json(n++ === 0 ? unwired({ block_hash: 'hash-1' }) : view()), {
      [`PUT ${PATH}`]: () => json(accepted('mail.wire', 'op-wire'), 202),
    });
    const { container } = renderPage(<MailTab id={ID} />);
    await shown();
    expect(act('wire')).toHaveTextContent('Make this the mail server');
    expect(screen.getByRole('heading', { name: 'Make this the mail server' })).toBeTruthy();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    fireEvent.change(q('#mailp-confirm')!, { target: { value: ` ${ID} ` } });
    fireEvent.click(act('wire')!);
    // No await before it: the click itself started the fresh sign-in.
    expect(freshAuthMock).toHaveBeenCalledTimes(1);
    expect(freshAuthMock.mock.calls[0]?.[0]).toEqual(FRESH_AUTH);
    expect(writes(sent)).toEqual([]);
    await waitFor(() => expect(writes(sent).length).toBe(1));
    expect(writes(sent)[0]).toEqual({
      method: 'PUT',
      path: PATH,
      query: '',
      body: { wired: true, confirm: ID, block_hash: 'hash-1', ...PROOF },
    });
    expect(await screen.findByText(`Wiring ${ID} as the mail server…`)).toBeTruthy();
    // Read again: now wired.
    await waitFor(() => expect(q('[data-mail-mode]')).toHaveTextContent('wired · 3 domains'));
  });

  it('wrong id or cancelled sign-in: inline, id kept, nothing sent', async () => {
    const sent = serve(unwired(), { [`PUT ${PATH}`]: () => json(accepted('mail.wire', 'x'), 202) });
    renderPage(<MailTab id={ID} />);
    await shown();
    const input = q<HTMLInputElement>('#mailp-confirm')!;
    const status = () => q('[data-mailp-status]')!;
    // The status is the wire form's own, next to its button.
    expect(q('[data-mail-wire-form] [data-mailp-status]')).toBe(status());

    // A wrong id: said inline, nothing starts or is sent.
    fireEvent.change(input, { target: { value: 'stalwar' } });
    fireEvent.click(act('wire')!);
    expect(status().textContent).toBe(`Type the instance id ${ID} to confirm.`);
    expect(status().querySelector('[role="alert"]')).toBeTruthy();
    expect(freshAuthMock).not.toHaveBeenCalled();
    expect(input.value).toBe('stalwar');

    // A cancelled sign-in: said inline, the typed id kept, nothing sent.
    freshAuthMock.mockRejectedValue(new FreshAuthError('cancelled', ''));
    fireEvent.change(input, { target: { value: ID } });
    fireEvent.click(act('wire')!);
    expect(freshAuthMock).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(status().textContent).toBe('The sign-in was cancelled: nothing changed.'));
    expect(status().querySelector('[role="alert"]')).toBeTruthy();
    expect(input.value).toBe(ID);
    expect(act('wire')!.disabled).toBe(false);
    expect(writes(sent)).toEqual([]);

    // A refused PUT stays inline too, the id kept.
    freshAuthMock.mockResolvedValue({ kind: 'proof', proof: PROOF });
    const sent2 = serve(unwired(), { [`PUT ${PATH}`]: () => json({ error: 'the fresh sign-in is too old' }, 403) });
    fireEvent.click(act('wire')!);
    await waitFor(() => expect(status().textContent).toBe('the fresh sign-in is too old'));
    expect(status().querySelector('[role="alert"]')).toBeTruthy();
    expect(input.value).toBe(ID);
    expect(writes(sent2).length).toBe(1);
  });

  it('leaving the tab during the sign-in cancels it', async () => {
    serve(unwired());
    freshAuthMock.mockReturnValue(new Promise(() => {}));
    const { unmount } = renderPage(<MailTab id={ID} />);
    await shown();
    fireEvent.change(q('#mailp-confirm')!, { target: { value: ID } });
    fireEvent.click(act('wire')!);
    expect(freshAuthMock).toHaveBeenCalledTimes(1);
    expect(cancelMock).not.toHaveBeenCalled();
    unmount();
    expect(cancelMock).toHaveBeenCalledTimes(1);
  });

  it('unwire dialog words with and without drain', async () => {
    const sent = serve(view(), { [`PUT ${PATH}`]: () => json(accepted('mail.unwire', 'op-u'), 202) });
    renderPage(<MailTab id={ID} />);
    await shown();

    // With drain (the default): Cancel is focused, Unwire is red; Cancel sends nothing.
    await userEvent.click(act('unwire')!);
    let dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByRole('heading', { name: `Unwire ${ID} as the mail server?` })).toBeTruthy();
    expect(dlg).toHaveTextContent('Every mail domain drains first; the provider stops once they are all off.');
    expect(dlg).toHaveTextContent('Every mail password is voided.');
    expect(within(dlg).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(q('#cf-approve')).toHaveTextContent('Unwire');
    expect(q('#cf-approve')!.className).toContain('bg-danger');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent)).toEqual([]);

    await userEvent.click(act('unwire')!);
    await userEvent.click(await screen.findByRole('button', { name: 'Unwire' }));
    await waitFor(() => expect(writes(sent)).toEqual([{ method: 'PUT', path: PATH, query: '', body: { wired: false, drain: true } }]));
    expect(await screen.findByText(`Unwiring ${ID}…`)).toBeTruthy();

    // Without drain: "Mail stops now".
    await userEvent.click(q('[data-mail-drain]')!);
    await userEvent.click(act('unwire')!);
    dlg = await screen.findByRole('dialog');
    expect(dlg).toHaveTextContent('Mail stops now: senders may bounce.');
    expect(dlg).not.toHaveTextContent('drains first');
    expect(dlg).toHaveTextContent('Every mail password is voided.');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Unwire' }));
    await waitFor(() => expect(writes(sent)[1]).toEqual({ method: 'PUT', path: PATH, query: '', body: { wired: false, drain: false } }));
  });

  it('tab read error', async () => {
    serve(() => json({ error: 'stalwart is no instance of a mail provider template' }, 404));
    const { container } = renderPage(<MailTab id={ID} />);
    const err = await waitFor(() => {
      const e = q('[data-mail-tab-error]');
      if (!e) throw new Error('no error');
      return e;
    });
    expect(err).toHaveAttribute('role', 'alert');
    expect(err).toHaveTextContent('stalwart is no instance of a mail provider template');
    expect(q('[data-mail-tab]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('phone: admin view card first', async () => {
    stubWide(false);
    serve(view());
    renderPage(<MailTab id={ID} />);
    await shown();
    const admin = q('[data-mail-admin-view]')!;
    const status = q('[data-mail-status-card]')!;
    const stop = q('[data-mail-stop]')!;
    // jsdom has no layout: the phone's order is the DOM order (admin view,
    // Status, Stop using it), the columns being display:contents there;
    // md:order-first puts Status back on top of the desktop's left column
    // (Playwright checks the real layout).
    expect(admin.compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(status.compareDocumentPosition(stop) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const left = q('[data-mail-col="left"]')!;
    const right = q('[data-mail-col="right"]')!;
    for (const col of [left, right]) {
      expect(col.className.split(' ')).toEqual(expect.arrayContaining(['contents', 'md:flex', 'md:flex-col']));
    }
    expect(q('[data-mail-grid]')!.className).toContain('md:grid-cols-2');
    expect(left).toContainElement(admin);
    expect(left).toContainElement(status);
    expect(q('[data-mail-status-slot]')!.className).toContain('md:order-first');
  });

  it('desktop: each column stacks on its own', async () => {
    // Wired, not held: the right column is Stop alone, at its top.
    serve(view());
    renderPage(<MailTab id={ID} />);
    await shown();
    const right = q('[data-mail-col="right"]')!;
    expect(right.children).toHaveLength(1);
    expect(right.firstElementChild).toBe(q('[data-mail-stop]'));
    // No grid placement that would leave a cell empty.
    expect(q('[data-mail-tab]')!.innerHTML).not.toMatch(/md:(row|col)-start/);
    cleanup();

    // Wired without the admin view: Status alone on the left, Stop on the right.
    serve(view({ admin_view: false }));
    renderPage(<MailTab id={ID} />);
    await shown();
    expect(q('[data-mail-col="left"]')!.children).toHaveLength(1);
    expect(q('[data-mail-col="left"]')).toContainElement(q('[data-mail-status-card]'));
    expect(q('[data-mail-col="right"]')!.firstElementChild).toBe(q('[data-mail-stop]'));
    cleanup();

    // Held: the re-confirm card on top of the right column, then Stop.
    serve(view({ held: { reason: 'changed', since: '2026-12-21T18:10:00Z' }, block_hash: 'h' }));
    renderPage(<MailTab id={ID} />);
    await shown();
    const r = q('[data-mail-col="right"]')!;
    expect(r.firstElementChild).toContainElement(q('[data-mail-wire-form]'));
    expect(r.lastElementChild).toBe(q('[data-mail-stop]'));
  });
});
