/**
 * The mail admin view's ticket hand-over (contract §19.13): the tab opens
 * before any await, the ticket goes over a MessageChannel offered only to
 * the view's origin, and it is never put in a URL or in any log.
 */

/**
 * adminViewWarning is the read-only admin view's warning for the provider's
 * label (contract §19.13).
 */
export function adminViewWarning(label?: string): string {
  const name = label || 'The mail server';
  return `${name}'s own admin screen is read-only here. Make changes in Portcullis (Settings → Mail); changes made elsewhere would bypass Portcullis's mail safeguards.`;
}

/**
 * validTicket checks that r has a url and ticket matching the expected
 * regexes (contract §19.13).
 */
export function validTicket(r: unknown): r is { url: string; ticket: string } {
  if (!r || typeof r !== 'object') return false;
  const obj = r as Record<string, unknown>;
  if (typeof obj.url !== 'string' || typeof obj.ticket !== 'string') return false;
  // url: ^https://[a-z0-9.-]+/portcullis/open$
  if (!/^https:\/\/[a-z0-9.-]+\/portcullis\/open$/.test(obj.url)) return false;
  // ticket: ^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$
  if (!/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(obj.ticket)) return false;
  return true;
}

export interface OpenAdminViewDeps {
  open: typeof window.open;
  post: () => Promise<unknown>;
  now?: () => number;
  setInterval?: typeof globalThis.setInterval;
  clearInterval?: typeof globalThis.clearInterval;
}

/**
 * openAdminView opens the admin view in a new tab (synchronously, before any
 * await), asks for a ticket, and hands it over. Returns 'blocked' if the
 * browser blocked the tab (no post is called), or 'opened' on success.
 * Throws if the post fails or returns invalid data.
 */
export async function openAdminView(deps: OpenAdminViewDeps): Promise<'blocked' | 'opened'> {
  const { open, post } = deps;

  // Open the tab first, synchronously in the click
  const name = 'portcullis-mail-admin-' + Date.now();
  const w = open('about:blank', name);

  if (!w) {
    // Blocked: no ticket is asked for
    return 'blocked';
  }

  // Clear the opener
  w.opener = null;

  try {
    // Ask for the ticket
    const r = await post();

    if (!validTicket(r)) {
      throw new Error('the Hub returned no admin view ticket');
    }

    const origin = new URL(r.url).origin;
    w.location.href = r.url;

    await handOver(w, origin, r.ticket, deps);
    return 'opened';
  } catch (e) {
    // Close the tab if it's still open
    if (!w.closed) {
      w.close();
    }
    throw e;
  }
}

export interface HandOverDeps {
  now?: () => number;
  setInterval?: typeof globalThis.setInterval;
  clearInterval?: typeof globalThis.clearInterval;
}

interface WindowLike {
  closed: boolean;
  postMessage(message: unknown, targetOrigin: string, transfer?: Transferable[]): void;
}

/**
 * handOver offers the tab a MessageChannel every 200 ms, with targetOrigin =
 * the view's origin, until the start page answers "ready" on one; then the
 * ticket goes over that channel alone, once. It rejects if the tab is closed
 * or after 55 s.
 */
export function handOver(
  w: WindowLike,
  origin: string,
  ticket: string,
  deps: HandOverDeps = {}
): Promise<void> {
  const helloEveryMs = 200;
  const handOverMs = 55000;

  const now = deps.now || (() => Date.now());
  const setIntervalFn = deps.setInterval || globalThis.setInterval;
  const clearIntervalFn = deps.clearInterval || globalThis.clearInterval;

  return new Promise((resolve, reject) => {
    const started = now();
    let done = false;
    let timer: ReturnType<typeof setIntervalFn> | null = null;
    const offered: MessagePort[] = [];

    // stop ends the offers and closes every channel but the one the ticket
    // goes on (closed after the send)
    function stop(keep?: MessagePort) {
      done = true;
      if (timer !== null) {
        clearIntervalFn(timer);
      }
      offered.forEach((p) => {
        if (p !== keep) p.close();
      });
    }

    function hello() {
      if (done) return;

      if (w.closed) {
        stop();
        reject(new Error("the admin view's tab was closed"));
        return;
      }

      if (now() - started > handOverMs) {
        stop();
        reject(new Error("the admin view didn't open in time: open it again"));
        return;
      }

      const ch = new MessageChannel();
      offered.push(ch.port1);

      ch.port1.onmessage = (m: MessageEvent) => {
        if (done || !m.data || m.data.type !== 'portcullis-mail-admin-ready') return;

        stop(ch.port1);
        ch.port1.postMessage({ type: 'portcullis-mail-admin-ticket', ticket });
        ch.port1.close();
        resolve();
      };

      try {
        w.postMessage({ type: 'portcullis-mail-admin-hello' }, origin, [ch.port2]);
      } catch (_) {
        ch.port1.close();
      }
    }

    timer = setIntervalFn(hello, helloEveryMs);
    hello();
  });
}
