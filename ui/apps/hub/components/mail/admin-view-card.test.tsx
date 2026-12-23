import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, cleanup, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES } from '../../test/test-render';
import { IMPERSONATING, json, makeSession, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AdminViewCard } from './admin-view-card';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mockSession(session = makeSession()) {
  mockApi({
    'GET /api/session': () => json(session),
  });
}

describe('<AdminViewCard>', () => {
  it('the warning uses the label', async () => {
    mockSession();

    renderWithSession(<AdminViewCard label="Stalwart" />);

    const card = await screen.findByTestId('mail-admin-view');
    expect(card).toBeInTheDocument();

    const warning = within(card).getByTestId('mail-admin-view-warning');
    expect(warning).toHaveTextContent(
      "Stalwart's own admin screen is read-only here. Make changes in Portcullis (Settings → Mail); changes made elsewhere would bypass Portcullis's mail safeguards."
    );

    const button = within(card).getByTestId('mail-admin-view-open');
    expect(button).toHaveTextContent("Open Stalwart's admin (read-only)");
  });

  it('blocked: no post, inline alert', async () => {
    mockSession();

    // Mock window.open to return null (blocked)
    const mockOpen = vi.fn(() => null);
    vi.stubGlobal('open', mockOpen);

    const mockPost = vi.fn();

    renderWithSession(<AdminViewCard label="Stalwart" onPost={mockPost} />);

    const button = await screen.findByTestId('mail-admin-view-open');
    await userEvent.click(button);

    // Should show inline alert
    await waitFor(() => {
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent(
        "Your browser blocked the admin view's new tab. Allow pop-ups for this page, then click again. (No ticket was asked for.)"
      );
    });

    // Post should not have been called
    expect(mockPost).not.toHaveBeenCalled();
    // Open was called with about:blank
    expect(mockOpen).toHaveBeenCalledWith('about:blank', expect.any(String));
  });

  it('malformed answer closes the tab', async () => {
    mockSession();

    const mockWindow = { location: { href: '' }, closed: false, close: vi.fn(), opener: {}, postMessage: vi.fn() };
    const mockOpen = vi.fn(() => mockWindow);
    vi.stubGlobal('open', mockOpen);

    const mockPost = vi.fn(async () => ({
      url: 'https://example.org/wrong',
      ticket: 'v1.a.b',
    }));

    renderWithSession(<AdminViewCard label="Stalwart" onPost={mockPost} />);

    const button = await screen.findByTestId('mail-admin-view-open');
    await userEvent.click(button);

    await waitFor(() => {
      expect(mockWindow.close).toHaveBeenCalled();
    });

    // Opener should be cleared
    expect(mockWindow.opener).toBeNull();

    // Should show error inline
    await waitFor(() => {
      const alert = screen.getByRole('alert');
      expect(alert).toBeInTheDocument();
    });
  });

  it('post error closes the tab', async () => {
    mockSession();

    const mockWindow = { location: { href: '' }, closed: false, close: vi.fn(), opener: {}, postMessage: vi.fn() };
    const mockOpen = vi.fn(() => mockWindow);
    vi.stubGlobal('open', mockOpen);

    const mockPost = vi.fn(async () => {
      throw new Error('server refused');
    });

    renderWithSession(<AdminViewCard label="Stalwart" onPost={mockPost} />);

    const button = await screen.findByTestId('mail-admin-view-open');
    await userEvent.click(button);

    await waitFor(() => {
      expect(mockWindow.close).toHaveBeenCalled();
    });

    // Opener should be cleared
    expect(mockWindow.opener).toBeNull();

    // Should show error inline
    await waitFor(() => {
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('server refused');
    });

    // Button should be enabled again after failure
    await waitFor(() => {
      expect(button).toBeEnabled();
    });
  });

  it('vitest-axe passes on the card', async () => {
    mockSession();

    const { container } = renderWithSession(<AdminViewCard label="Stalwart" />);

    // Wait for the card to load
    await screen.findByTestId('mail-admin-view');

    const results = await axe(container, AXE_RULES);
    expect(results.violations).toEqual([]);
  });

  it('shows opening state with busy button and explanation', async () => {
    mockSession();

    // Create a promise we control
    let resolvePost: (value: unknown) => void;
    const postPromise = new Promise((resolve) => {
      resolvePost = resolve;
    });

    const mockWindow = { location: { href: '' }, closed: true, close: vi.fn(), opener: {}, postMessage: vi.fn() };
    const mockOpen = vi.fn(() => mockWindow);
    vi.stubGlobal('open', mockOpen);

    const mockPost = vi.fn(() => postPromise);

    renderWithSession(<AdminViewCard label="Stalwart" onPost={mockPost} />);

    const button = await screen.findByTestId('mail-admin-view-open');
    await userEvent.click(button);

    // Should show busy state
    await waitFor(() => {
      expect(button).toBeDisabled();
      expect(button).toHaveTextContent('Opening the admin view…');
    });

    // Should show explanation
    expect(
      screen.getByText(
        'A new tab opens. Its one-time ticket is handed to it directly (valid 60 s), never put in a URL. The opening is audited.'
      )
    ).toBeInTheDocument();

    // Resolve with valid ticket (window is already closed so hand-over fails quickly)
    resolvePost!({
      url: 'https://mail.example.org/portcullis/open',
      ticket: 'v1.abc.def',
    });

    // Wait for error
    await waitFor(() => expect(screen.queryByRole('alert')).toBeInTheDocument(), { timeout: 1000 });

    // Opener should be cleared
    expect(mockWindow.opener).toBeNull();
  });

  it('impersonating: button disabled with READ_ONLY_REASON', async () => {
    mockSession(makeSession({ impersonation: IMPERSONATING }));

    renderWithSession(<AdminViewCard label="Stalwart" />);

    const button = await screen.findByTestId('mail-admin-view-open');
    await waitFor(() => expect(button).toBeDisabled());
    expect(button.closest('[data-write-blocked]')).toHaveTextContent(READ_ONLY_REASON);
  });

  it('default post via mockApi', async () => {
    mockApi({
      'GET /api/session': () => json(makeSession()),
      'POST /api/mail/admin-view': () => json({ url: 'https://mail.example.org/portcullis/open', ticket: 'v1.abc.def' }),
    });

    const mockWindow = { location: { href: '' }, closed: true, close: vi.fn(), opener: {}, postMessage: vi.fn() };
    const mockOpen = vi.fn(() => mockWindow);
    vi.stubGlobal('open', mockOpen);

    renderWithSession(<AdminViewCard label="Stalwart" />);

    const button = await screen.findByTestId('mail-admin-view-open');
    await userEvent.click(button);

    // Wait for navigation (window is closed so hand-over will fail)
    await waitFor(() => expect(mockWindow.location.href).toBe('https://mail.example.org/portcullis/open'), { timeout: 1000 });

    // Error should appear
    await waitFor(() => expect(screen.queryByRole('alert')).toBeInTheDocument(), { timeout: 1000 });
  });
});
