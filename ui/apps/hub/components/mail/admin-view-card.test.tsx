import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, cleanup, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES } from '../../test/test-render';
import { json, makeSession, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { Toaster } from '@portcullis/ui';
import { AdminViewCard } from './admin-view-card';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mockSession() {
  mockApi({
    'GET /api/session': () => json(makeSession()),
  });
}

describe('<AdminViewCard>', () => {
  it('the warning uses the label', async () => {
    mockSession();

    renderWithSession(
      <>
        <AdminViewCard label="Stalwart" />
        <Toaster />
      </>
    );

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

    renderWithSession(
      <>
        <AdminViewCard label="Stalwart" onPost={mockPost} />
        <Toaster />
      </>
    );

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
  });

  it('malformed answer closes the tab', async () => {
    mockSession();

    const mockWindow = { location: { href: '' }, closed: false, close: vi.fn(), opener: null, postMessage: vi.fn() };
    const mockOpen = vi.fn(() => mockWindow);
    vi.stubGlobal('open', mockOpen);

    const mockPost = vi.fn(async () => ({
      url: 'https://example.org/wrong',
      ticket: 'v1.a.b',
    }));

    renderWithSession(
      <>
        <AdminViewCard label="Stalwart" onPost={mockPost} />
        <Toaster />
      </>
    );

    const button = await screen.findByTestId('mail-admin-view-open');
    await userEvent.click(button);

    await waitFor(() => {
      expect(mockWindow.close).toHaveBeenCalled();
    });

    // Should show error inline
    await waitFor(() => {
      const alert = screen.getByRole('alert');
      expect(alert).toBeInTheDocument();
    });
  });

  it('post error closes the tab', async () => {
    mockSession();

    const mockWindow = { location: { href: '' }, closed: false, close: vi.fn(), opener: null, postMessage: vi.fn() };
    const mockOpen = vi.fn(() => mockWindow);
    vi.stubGlobal('open', mockOpen);

    const mockPost = vi.fn(async () => {
      throw new Error('server refused');
    });

    renderWithSession(
      <>
        <AdminViewCard label="Stalwart" onPost={mockPost} />
        <Toaster />
      </>
    );

    const button = await screen.findByTestId('mail-admin-view-open');
    await userEvent.click(button);

    await waitFor(() => {
      expect(mockWindow.close).toHaveBeenCalled();
    });

    // Should show error inline
    await waitFor(() => {
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('server refused');
    });
  });

  it('vitest-axe passes on the card', async () => {
    mockSession();

    const { container } = renderWithSession(
      <>
        <AdminViewCard label="Stalwart" />
        <Toaster />
      </>
    );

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

    const mockWindow = { location: { href: '' }, closed: false, close: vi.fn(), opener: null, postMessage: vi.fn() };
    const mockOpen = vi.fn(() => mockWindow);
    vi.stubGlobal('open', mockOpen);

    const mockPost = vi.fn(() => postPromise);

    renderWithSession(
      <>
        <AdminViewCard label="Stalwart" onPost={mockPost} />
        <Toaster />
      </>
    );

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

    // Resolve with valid ticket (but make hand-over fail quickly by closing the window)
    resolvePost!({
      url: 'https://mail.example.org/portcullis/open',
      ticket: 'v1.abc.def',
    });

    // Wait for the navigation to happen
    await waitFor(() => expect(mockWindow.location.href).toBe('https://mail.example.org/portcullis/open'));
  });
});
