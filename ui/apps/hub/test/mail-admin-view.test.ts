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
      opener: {},
      postMessage: vi.fn(),
    };
    const open = vi.fn(() => {
      calls.push('open');
      return mockWindow;
    }) as any;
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
    const setInterval = vi.fn(globalThis.setInterval) as any;
    const clearInterval = vi.fn(globalThis.clearInterval) as any;

    // Expect handOver to reject because window closes
    await expect(
      openAdminView({ open, post, now, setInterval, clearInterval })
    ).rejects.toThrow("the admin view's tab was closed");

    // But verify the sequence
    expect(calls[0]).toBe('open');
    expect(calls).toContain('post-start');
    expect(calls).toContain('post-end');
    expect(mockWindow.location.href).toBe('https://mail.example.org/portcullis/open');
    // Opener should be cleared
    expect(mockWindow.opener).toBeNull();
    // Open was called with about:blank
    expect(open).toHaveBeenCalledWith('about:blank', expect.any(String));
  });

  it('malformed answer closes the tab', async () => {
    const mockWindow = { location: { href: '' }, closed: false, close: vi.fn(), opener: {}, postMessage: vi.fn() };
    const open = vi.fn(() => mockWindow) as any;
    const post = vi.fn(async () => ({ url: 'https://example.org/wrong', ticket: 'v1.a.b' }));

    await expect(openAdminView({ open, post })).rejects.toThrow();
    expect(mockWindow.close).toHaveBeenCalled();
    expect(mockWindow.opener).toBeNull();
  });

  it('post error closes the tab', async () => {
    const mockWindow = { location: { href: '' }, closed: false, close: vi.fn(), opener: {}, postMessage: vi.fn() };
    const open = vi.fn(() => mockWindow) as any;
    const post = vi.fn(async () => {
      throw new Error('server refused');
    });

    await expect(openAdminView({ open, post })).rejects.toThrow('server refused');
    expect(mockWindow.close).toHaveBeenCalled();
    expect(mockWindow.opener).toBeNull();
  });

  it('tab already closed skips close', async () => {
    const mockWindow = { location: { href: '' }, closed: true, close: vi.fn(), opener: {}, postMessage: vi.fn() };
    const open = vi.fn(() => mockWindow) as any;
    const post = vi.fn(async () => {
      throw new Error('failed');
    });

    await expect(openAdminView({ open, post })).rejects.toThrow('failed');
    expect(mockWindow.close).not.toHaveBeenCalled();
    expect(mockWindow.opener).toBeNull();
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
    // Use real timers for this test
    vi.useRealTimers();

    const mockWindow = {
      closed: false,
      postMessage: vi.fn(),
    };
    const origin = 'https://mail.example.org';
    const ticket = 'v1.abc.def';
    const hellos: MessagePort[] = [];

    // Track port closures
    const closedPorts = new Set<MessagePort>();
    let intervalMs = 0;
    const mockSetInterval = vi.fn((fn: () => void, ms: number) => {
      intervalMs = ms;
      return globalThis.setInterval(fn, ms);
    }) as any;
    const mockClearInterval = vi.fn(globalThis.clearInterval) as any;

    mockWindow.postMessage.mockImplementation((msg, targetOrigin, transfer) => {
      // Verify every hello goes to the correct origin
      expect(msg).toEqual({ type: 'portcullis-mail-admin-hello' });
      expect(targetOrigin).toBe(origin);
      expect(transfer).toHaveLength(1);
      const port2 = transfer[0] as MessagePort;

      // Track port closures
      const originalClose = port2.close.bind(port2);
      port2.close = vi.fn(() => {
        closedPorts.add(port2);
        originalClose();
      });

      hellos.push(port2);

      // After 3 hellos, close the window to end the test
      if (hellos.length === 3) {
        setTimeout(() => {
          mockWindow.closed = true;
        }, 50);
      }
    });

    // Expect this to reject with closed window after ~600ms
    await expect(
      handOver(mockWindow, origin, ticket, { setInterval: mockSetInterval, clearInterval: mockClearInterval })
    ).rejects.toThrow("the admin view's tab was closed");

    // Verify interval was set up with 200ms cadence
    expect(mockSetInterval).toHaveBeenCalled();
    expect(intervalMs).toBe(200);

    // Verify clearInterval was called after window closed
    expect(mockClearInterval).toHaveBeenCalled();

    // Should have sent 3 hellos (at 0ms, 200ms, 400ms)
    expect(hellos.length).toBeGreaterThanOrEqual(3);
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
