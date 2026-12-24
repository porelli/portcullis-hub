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
    vi.unstubAllGlobals();
  });

  it('hello every 200 ms to the origin only; the ticket goes once on the ready port; other ports closed', async () => {
    // Create fake MessageChannel
    interface FakePort {
      postMessage: ReturnType<typeof vi.fn>;
      close: ReturnType<typeof vi.fn>;
      onmessage: ((e: MessageEvent) => void) | null;
      _paired?: FakePort;
    }

    const channels: Array<{ port1: FakePort; port2: FakePort }> = [];

    class FakeMessageChannel {
      port1: FakePort;
      port2: FakePort;

      constructor() {
        const port1: FakePort = {
          postMessage: vi.fn((msg: unknown) => {
            // Simulate posting through the channel to the other port
            if (port2.onmessage) {
              port2.onmessage({ data: msg } as MessageEvent);
            }
          }),
          close: vi.fn(),
          onmessage: null,
          _paired: undefined as any,
        };

        const port2: FakePort = {
          postMessage: vi.fn((msg: unknown) => {
            // Simulate posting through the channel to the other port
            if (port1.onmessage) {
              port1.onmessage({ data: msg } as MessageEvent);
            }
          }),
          close: vi.fn(),
          onmessage: null,
          _paired: port1,
        };

        port1._paired = port2;
        this.port1 = port1;
        this.port2 = port2;
        channels.push({ port1, port2 });
      }
    }

    vi.stubGlobal('MessageChannel', FakeMessageChannel);

    const mockWindow = {
      closed: false,
      postMessage: vi.fn(),
    };
    const origin = 'https://mail.example.org';
    const ticket = 'v1.abc.def';

    mockWindow.postMessage.mockImplementation((msg, targetOrigin, transfer) => {
      // Verify every hello goes to the correct origin
      expect(msg).toEqual({ type: 'portcullis-mail-admin-hello' });
      expect(targetOrigin).toBe(origin);
      expect(transfer).toHaveLength(1);
      // port2 is transferred
      expect(transfer[0]).toBe(channels[channels.length - 1]!.port2);
    });

    const promise = handOver(mockWindow, origin, ticket);

    // Let 3 hellos go out (at 0ms, 200ms, 400ms)
    expect(channels.length).toBe(1); // First hello is immediate
    vi.advanceTimersByTime(200);
    expect(channels.length).toBe(2);
    vi.advanceTimersByTime(200);
    expect(channels.length).toBe(3);

    // Fire ready on the 2nd hello's port1 (index 1)
    const readyChannel = channels[1]!;
    readyChannel.port1.onmessage?.({ data: { type: 'portcullis-mail-admin-ready' } } as MessageEvent);

    // Wait for hand-over to complete
    await promise;

    // Assert the ticket was posted exactly once on port1 as the ticket message
    const ticketCalls = readyChannel.port1.postMessage.mock.calls.filter(
      (call) => call[0] && typeof call[0] === 'object' && (call[0] as any).type === 'portcullis-mail-admin-ticket'
    );
    expect(ticketCalls).toHaveLength(1);
    expect(ticketCalls[0]![0]).toEqual({ type: 'portcullis-mail-admin-ticket', ticket });

    // Assert ports 0 and 2 (earlier and later) were closed
    expect(channels[0]!.port1.close).toHaveBeenCalled();
    expect(channels[2]!.port1.close).toHaveBeenCalled();
    // Port 1 (the ready channel) should also be closed after sending the ticket
    expect(readyChannel.port1.close).toHaveBeenCalled();

    // Fire ready again on the 2nd port and assert no second ticket
    readyChannel.port1.onmessage?.({ data: { type: 'portcullis-mail-admin-ready' } } as MessageEvent);

    // Still only one ticket call
    const ticketCallsAfter = readyChannel.port1.postMessage.mock.calls.filter(
      (call) => call[0] && typeof call[0] === 'object' && (call[0] as any).type === 'portcullis-mail-admin-ticket'
    );
    expect(ticketCallsAfter).toHaveLength(1);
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
