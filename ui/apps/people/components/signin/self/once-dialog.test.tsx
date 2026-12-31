/**
 * Plan 9e Task 5: the shown-once dialog (TestMySignInDownloadDialog,
 * TestMySignInFixRound1's Escape case; Review Focus 1, 2 and 5).
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { BrowserCertAnswer } from '@portcullis/api';
import { OnceDialog, b64Bytes, type OnceAnswer } from './once-dialog';
import { renderSelf, serveSelf } from '../../../test/self-harness';
import { stubBlobURLs } from '../../../test/blob-urls';
import { AXE_RULES } from '../../../test/render-people';

let restoreNav = () => {};
beforeEach(() => {
  // Now is the certificate's first day (2026): its 2027 end shows its year.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
});
afterEach(async () => {
  restoreNav();
  cleanup();
  vi.useRealTimers();
  // An unmounted dialog drops its secret a tick later: let it, here.
  await new Promise((r) => setTimeout(r, 1));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

const PW = 'T9qw-4Lmz-Pc2v';
const P12 = btoa('\x30\x82\x01\x02pkcs12-bytes');

function certAnswer(over: Partial<BrowserCertAnswer> = {}): BrowserCertAnswer {
  return {
    p12: P12,
    password: PW,
    filename: 'bob-browser.p12',
    certificate: {
      serial: '4F2A9C02',
      kind: 'browser',
      status: 'valid',
      not_before: '2026-12-22T00:00:00Z',
      not_after: '2027-01-21T12:00:00Z',
    },
    ...over,
  } as BrowserCertAnswer;
}

/** A host that holds the answer in state, as the page does. */
function mount(once: OnceAnswer) {
  serveSelf('bob');
  const closed = vi.fn();
  function Host() {
    const [a, setA] = React.useState<OnceAnswer | null>(once);
    return a ? (
      <OnceDialog
        {...a}
        onClosed={() => {
          closed();
          setA(null);
        }}
      />
    ) : null;
  }
  const r = renderSelf(<Host />);
  return { r, closed };
}

const count = (hay: string, needle: string) => hay.split(needle).length - 1;

describe('<OnceDialog>', () => {
  it('one blob link, the password once, revoked after the click', async () => {
    const b = stubBlobURLs();
    restoreNav = b.restore;
    mount({ kind: 'browser_cert', answer: certAnswer() });
    const dlg = await screen.findByRole('dialog', { name: 'Your new browser certificate' });
    const link = dlg.querySelector<HTMLAnchorElement>('a[data-msi-dl]')!;
    await waitFor(() => expect(link.getAttribute('href')).toBe('blob:1'));
    expect(b.create).toHaveBeenCalledTimes(1);
    expect(b.blobs[0]!.type).toBe('application/x-pkcs12');
    expect(new Uint8Array(await b.blobs[0]!.arrayBuffer())).toEqual(b64Bytes(P12));
    expect(link).toHaveAttribute('download', 'bob-browser.p12');
    expect(link).toHaveTextContent('Download bob-browser.p12');
    expect(dlg.querySelector('[data-msi-pw]')).toHaveTextContent(PW);
    expect(count(document.body.innerHTML, PW)).toBe(1);
    expect(dlg).toHaveTextContent(
      'This password is shown only now. Your browser or computer asks for it when you open the file to install the certificate. The file can’t be downloaded again later: if you lose it, revoke this certificate and create a new one. It works until 21 Jan 2027.'
    );
    expect(dlg.querySelector('[data-msi-dlg="done"]')).toHaveTextContent('I’ve saved both');
    expect((await axe(dlg, AXE_RULES)).violations).toEqual([]);

    // A click: that URL is revoked right after, a new one armed.
    fireEvent.click(link);
    await waitFor(() => expect(b.revoked).toEqual(['blob:1']));
    await waitFor(() => expect(link.getAttribute('href')).toBe('blob:2'));
    expect(dlg.querySelector('[data-msi-dlg-status]')).toHaveTextContent(
      'Downloaded bob-browser.p12: install it, then keep the password with it.'
    );
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(location.href).not.toContain(PW);
  });

  it('Copy says how it went', async () => {
    const b = stubBlobURLs();
    restoreNav = b.restore;
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied'));
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    mount({ kind: 'browser_cert', answer: certAnswer() });
    const dlg = await screen.findByRole('dialog');
    const copy = dlg.querySelector<HTMLButtonElement>('[data-msi-dlg="copy"]')!;
    const st = dlg.querySelector('[data-msi-dlg-status]')!;
    fireEvent.click(copy);
    await waitFor(() => expect(st).toHaveTextContent('Password copied.'));
    expect(writeText).toHaveBeenCalledWith(PW);
    fireEvent.click(copy);
    await waitFor(() => expect(st).toHaveTextContent('Copy failed: select the password and copy it.'));
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
    fireEvent.click(copy);
    expect(st).toHaveTextContent('Copy isn’t available here: select the password and copy it.');
  });

  it('Escape asks; Keep it open keeps; Close drops everything', async () => {
    const b = stubBlobURLs();
    restoreNav = b.restore;
    const user = userEvent.setup();
    const { closed } = mount({ kind: 'browser_cert', answer: certAnswer() });
    const dlg = await screen.findByRole('dialog', { name: 'Your new browser certificate' });
    await waitFor(() => expect(b.urls).toHaveLength(1));
    // A click outside does nothing.
    fireEvent.pointerDown(document.body);
    expect(screen.getByRole('dialog', { name: 'Your new browser certificate' })).toBe(dlg);

    await user.keyboard('{Escape}');
    const ESC = { name: 'The password won’t be shown again: close?' };
    let ask = await screen.findByRole('dialog', ESC);
    expect(ask).toHaveTextContent(
      'Pressing Escape doesn’t close this silently. Close only if you saved the file and its password.'
    );
    const keep = within(ask).getByRole('button', { name: 'Keep it open' });
    await waitFor(() => expect(keep).toHaveFocus());
    await user.click(keep);
    await waitFor(() => expect(screen.queryByRole('dialog', ESC)).toBeNull());
    expect(screen.getByRole('dialog', { name: 'Your new browser certificate' })).toHaveTextContent(PW);
    expect(closed).not.toHaveBeenCalled();

    // The × asks too.
    await user.click(within(dlg).getByRole('button', { name: 'Close' }));
    ask = await screen.findByRole('dialog', ESC);
    // The confirm's red Close (its own × comes after it).
    await user.click(within(ask).getAllByRole('button', { name: 'Close' })[0]!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(closed).toHaveBeenCalledTimes(1);
    expect(document.body.innerHTML).not.toContain(PW);
    expect(document.querySelector('[data-msi-dl]')).toBeNull();
    expect([...b.revoked].sort()).toEqual([...b.urls].sort());
    expect(b.parts.length).toBeGreaterThan(0);
    for (const p of b.parts) expect(p.every((x) => x === 0)).toBe(true);
  });

  it('pagehide and unmount drop it; nothing in the query cache', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let b = stubBlobURLs();
    restoreNav = b.restore;
    const m = mount({ kind: 'browser_cert', answer: certAnswer() });
    await screen.findByRole('dialog');
    await waitFor(() => expect(b.urls).toHaveLength(1));
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(m.closed).toHaveBeenCalledTimes(1);
    expect(b.revoked).toEqual(['blob:1']);
    for (const p of b.parts) expect(p.every((x) => x === 0)).toBe(true);
    expect(
      JSON.stringify(
        m.r.client
          .getQueryCache()
          .getAll()
          .map((q) => q.state.data)
      )
    ).not.toContain(PW);
    expect(m.r.client.getMutationCache().getAll()).toHaveLength(0);
    cleanup();
    restoreNav();

    // Unmount (leaving the page in the app): the same, a tick later.
    b = stubBlobURLs();
    restoreNav = b.restore;
    serveSelf('bob');
    const closed = vi.fn();
    const r = renderSelf(<OnceDialog kind="browser_cert" answer={certAnswer()} onClosed={closed} />);
    await screen.findByRole('dialog');
    await waitFor(() => expect(b.urls).toHaveLength(1));
    r.unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(closed).toHaveBeenCalledTimes(1);
    expect(b.revoked).toEqual(['blob:1']);
    for (const p of b.parts) expect(p.every((x) => x === 0)).toBe(true);
  });

  it('filename and password are text', async () => {
    const b = stubBlobURLs();
    restoreNav = b.restore;
    mount({
      kind: 'browser_cert',
      answer: certAnswer({ filename: 'bob <img src=x onerror=alert(1)>.p12', password: '<b>x</b>&amp;' }),
    });
    const dlg = await screen.findByRole('dialog');
    const link = dlg.querySelector<HTMLAnchorElement>('a[data-msi-dl]')!;
    expect(link.getAttribute('download')).toBe('bobimgsrcxonerroralert1.p12');
    expect(link).toHaveTextContent('Download bobimgsrcxonerroralert1.p12');
    expect(dlg.querySelector('img')).toBeNull();
    const code = dlg.querySelector('[data-msi-pw]')!;
    expect(code.textContent).toBe('<b>x</b>&amp;');
    expect(code.querySelector('b')).toBeNull();
    // A dot file or nothing usable: the default name.
    cleanup();
    mount({ kind: 'browser_cert', answer: certAnswer({ filename: '../.p12' }) });
    const d2 = await screen.findByRole('dialog');
    expect(d2.querySelector('a[data-msi-dl]')).toHaveAttribute('download', 'browser-certificate.p12');
  });

  it('mail: the password, the settings and the Apple profile', async () => {
    const b = stubBlobURLs();
    restoreNav = b.restore;
    mount({
      kind: 'mail',
      answer: { id: 'm9', password: 'wq3x-Lp8v-Hn2k-7mRt', mobileconfig_b64: btoa('<plist/>') },
      settings: 'IMAP mail.example.org:993 SSL/TLS · SMTP mail.example.org:465 SSL/TLS · username bob@example.org',
    });
    const dlg = await screen.findByRole('dialog', { name: 'Your new mail password' });
    expect(dlg.querySelector('[data-msi-mailsecret]')).toHaveTextContent('wq3x-Lp8v-Hn2k-7mRt');
    expect(dlg).toHaveTextContent(
      'This password is shown only now. Type it into your mail app with these settings: IMAP mail.example.org:993 SSL/TLS · SMTP mail.example.org:465 SSL/TLS · username bob@example.org.'
    );
    const link = await waitFor(() => {
      const a = dlg.querySelector<HTMLAnchorElement>('a[data-msi-dl]');
      expect(a).not.toBeNull();
      return a!;
    });
    expect(link).toHaveAttribute('download', 'mail.mobileconfig');
    expect(link).toHaveTextContent('Download for iPhone, iPad or Mac');
    expect(dlg).toHaveTextContent('a profile that sets up the account with this password');
    expect(b.blobs[0]!.type).toBe('application/x-apple-aspen-config');
    fireEvent.click(link);
    await waitFor(() =>
      expect(dlg.querySelector('[data-msi-dlg-status]')).toHaveTextContent(
        'Downloaded mail.mobileconfig: open it to install the account.'
      )
    );
    expect(dlg.querySelector('[data-msi-dlg="done"]')).toHaveTextContent('Done');
    cleanup();
    // Without a profile: no download.
    mount({ kind: 'mail', answer: { id: 'm9', password: 'p', mobileconfig_b64: '' }, settings: 's' });
    const d2 = await screen.findByRole('dialog');
    expect(d2.querySelector('[data-msi-dl]')).toBeNull();
  });
});
