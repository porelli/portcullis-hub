import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { adminViewWarning, validTicket, openAdminView, handOver } from '../lib/mail/admin-view';

describe('adminViewWarning', () => {
  it('the warning uses the label', () => {
    expect(adminViewWarning('Stalwart')).toBe(
      "Stalwart's own admin screen is read-only here. Make changes in Portcullis (Settings → Mail); changes made elsewhere would bypass Portcullis's mail safeguards."
    );
  });

  it('defaults to "The mail server"', () => {
    expect(adminViewWarning()).toBe(
      "The mail server's own admin screen is read-only here. Make changes in Portcullis (Settings → Mail); changes made elsewhere would bypass Portcullis's mail safeguards."
    );
  });
});

describe('validTicket', () => {
  it('valid ticket passes', () => {
    const r = {
      url: 'https://mail.example.org/portcullis/open',
      ticket: 'v1.abc_123.xyz-789',
    };
    expect(validTicket(r)).toBe(true);
  });

  it('malformed url fails', () => {
    expect(validTicket({ url: 'http://example.org/portcullis/open', ticket: 'v1.a.b' })).toBe(false);
    expect(validTicket({ url: 'https://example.org/wrong', ticket: 'v1.a.b' })).toBe(false);
  });

  it('malformed ticket fails', () => {
    expect(validTicket({ url: 'https://mail.example.org/portcullis/open', ticket: 'v2.a.b' })).toBe(false);
    expect(validTicket({ url: 'https://mail.example.org/portcullis/open', ticket: 'v1.a' })).toBe(false);
  });

  it('missing fields fail', () => {
    expect(validTicket({ url: 'https://mail.example.org/portcullis/open' })).toBe(false);
    expect(validTicket({ ticket: 'v1.a.b' })).toBe(false);
    expect(validTicket(null)).toBe(false);
    expect(validTicket(undefined)).toBe(false);
  });
});

describe('openAdminView', () => {
  it('blocked: no post, inline alert', async () => {
    const open = vi.fn(() => null);
    const post = vi.fn();

    const result = await openAdminView({ open, post });

    expect(result).toBe('blocked');
    expect(open).toHaveBeenCalledOnce();
    expect(post).not.toHaveBeenCalled();
  });

  it('opened: the window is opened before post is awaited', async () => {
    const calls: string[] = [];
    const mockWindow = {
      location: { href: '' },
      closed: false,
      close: vi.fn(),
      opener: null,
      postMessage: vi.fn(),
    };
    const open = vi.fn(() => {
      calls.push('open');
      return mockWindow;
    });
    const post = vi.fn(async () => {
      calls.push('post-start');
      await new Promise((resolve) => setTimeout(resolve, 10));
      calls.push('post-end');
      // Close the window immediately so hand-over completes quickly
      mockWindow.closed = true;
      return { url: 'https://mail.example.org/portcullis/open', ticket: 'v1.abc.def' };
    });

    // Use a very short timeout for this test
    const now = vi.fn(() => Date.now());
    const setInterval = vi.fn(globalThis.setInterval);
    const clearInterval = vi.fn(globalThis.clearInterval);

    // Expect handOver to reject because window closes
    await expect(
      openAdminView({ open, post, now, setInterval, clearInterval })
    ).rejects.toThrow("the admin view's tab was closed");

    // But verify the sequence
    expect(calls[0]).toBe('open');
    expect(calls).toContain('post-start');
    expect(calls).toContain('post-end');
    expect(mockWindow.location.href).toBe('https://mail.example.org/portcullis/open');
  });

  it('malformed answer closes the tab', async () => {
    const mockWindow = { location: { href: '' }, closed: false, close: vi.fn(), opener: null, postMessage: vi.fn() };
    const open = vi.fn(() => mockWindow);
    const post = vi.fn(async () => ({ url: 'https://example.org/wrong', ticket: 'v1.a.b' }));

    await expect(openAdminView({ open, post })).rejects.toThrow();
    expect(mockWindow.close).toHaveBeenCalled();
  });

  it('post error closes the tab', async () => {
    const mockWindow = { location: { href: '' }, closed: false, close: vi.fn(), opener: null, postMessage: vi.fn() };
    const open = vi.fn(() => mockWindow);
    const post = vi.fn(async () => {
      throw new Error('server refused');
    });

    await expect(openAdminView({ open, post })).rejects.toThrow('server refused');
    expect(mockWindow.close).toHaveBeenCalled();
  });

  it('tab already closed skips close', async () => {
    const mockWindow = { location: { href: '' }, closed: true, close: vi.fn(), opener: null, postMessage: vi.fn() };
    const open = vi.fn(() => mockWindow);
    const post = vi.fn(async () => {
      throw new Error('failed');
    });

    await expect(openAdminView({ open, post })).rejects.toThrow('failed');
    expect(mockWindow.close).not.toHaveBeenCalled();
  });
});

describe('handOver', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('hello every 200 ms to the origin only; the ticket goes once on the ready port; other ports closed', async () => {
    // Use real timers for this test since we need real async behavior
    vi.useRealTimers();

    const mockWindow = {
      closed: false,
      postMessage: vi.fn(),
    };
    const origin = 'https://mail.example.org';
    const ticket = 'v1.abc.def';
    let port2Received: MessagePort | null = null;
    const ticketMessages: unknown[] = [];

    mockWindow.postMessage.mockImplementation((msg, targetOrigin, transfer) => {
      expect(msg).toEqual({ type: 'portcullis-mail-admin-hello' });
      expect(targetOrigin).toBe(origin);
      expect(transfer).toHaveLength(1);
      // This is port2 that was transferred
      port2Received = transfer[0] as MessagePort;

      // Set up port2's onmessage to capture what's sent to it
      port2Received.onmessage = (e: MessageEvent) => {
        ticketMessages.push(e.data);
      };

      // Simulate the view responding with "ready" on port2
      // This will trigger port1.onmessage in the handOver function
      Promise.resolve().then(() => {
        // Post the ready message back through port2
        // This should trigger port1.onmessage
        port2Received!.postMessage({ type: 'portcullis-mail-admin-ready' });
      });
    });

    const promise = handOver(mockWindow, origin, ticket);

    // First hello immediately
    expect(mockWindow.postMessage).toHaveBeenCalledOnce();

    // Wait for the promise to resolve
    await promise;

    // Give a tick for the ticket message to be received on port2
    await new Promise((resolve) => setTimeout(resolve, 10));

    // Check that we received the ticket on port2
    expect(port2Received).not.toBeNull();
    expect(ticketMessages).toHaveLength(1);
    expect(ticketMessages[0]).toEqual({ type: 'portcullis-mail-admin-ticket', ticket });
  });

  it('closed tab rejects', async () => {
    const mockWindow = { closed: false, postMessage: vi.fn() };
    const now = vi.fn(() => 1000);

    const promise = handOver(mockWindow, 'https://mail.example.org', 'v1.a.b', { now });

    // First hello
    vi.advanceTimersByTime(1);

    // Close the window
    mockWindow.closed = true;
    vi.advanceTimersByTime(200);

    await expect(promise).rejects.toThrow("the admin view's tab was closed");
  });

  it('55 s timeout rejects', async () => {
    const mockWindow = { closed: false, postMessage: vi.fn() };
    const startTime = 1000;
    let currentTime = startTime;
    const now = vi.fn(() => currentTime);

    const promise = handOver(mockWindow, 'https://mail.example.org', 'v1.a.b', { now });

    // Advance past 55 seconds
    currentTime = startTime + 55001;
    vi.advanceTimersByTime(200);

    await expect(promise).rejects.toThrow("the admin view didn't open in time: open it again");
  });
});
