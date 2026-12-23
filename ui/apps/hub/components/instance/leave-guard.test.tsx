import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfirmProvider } from '@portcullis/ui';
import { LeaveGuardProvider, useClearLeaveGuards, useGuardedNavigate, useLeaveGuard } from './leave-guard';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), prefetch: vi.fn() }),
}));

const START = '/apps/instance/?id=nextcloud-family&tab=settings';

/** A dirty-able source plus the links and buttons the tests click. */
function Page({ initialDirty = true, onLink }: { initialDirty?: boolean; onLink?: () => void }) {
  const [dirty, setDirty] = React.useState(initialDirty);
  useLeaveGuard('settings', dirty, 'Nextcloud · Family');
  const nav = useGuardedNavigate();
  const clear = useClearLeaveGuards();
  return (
    <div>
      {/* The click handler stands in for next/link's own (a React onClick). */}
      <a
        href="/backups/"
        onClick={(e) => {
          e.preventDefault();
          onLink?.();
        }}
      >
        Backups
      </a>
      <a href="#top">Top</a>
      <a href="/audit/" target="_blank">
        Audit
      </a>
      <a href="/files/a.txt" download>
        File
      </a>
      <button type="button" onClick={() => setDirty(false)}>
        Clean
      </button>
      <button type="button" onClick={() => void nav('/apps/')}>
        Go apps
      </button>
      <button type="button" onClick={clear}>
        Clear
      </button>
    </div>
  );
}

function renderGuard(ui: React.ReactElement) {
  return render(
    <ConfirmProvider>
      <LeaveGuardProvider>{ui}</LeaveGuardProvider>
    </ConfirmProvider>
  );
}

beforeEach(() => {
  window.history.replaceState(null, '', START);
  push.mockReset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const here = () => window.location.pathname + window.location.search;

describe('<LeaveGuardProvider>', () => {
  it('leave guard asks on a link click; Stay keeps the URL; Leave navigates', async () => {
    const onLink = vi.fn();
    renderGuard(<Page onLink={onLink} />);
    await userEvent.click(screen.getByRole('link', { name: 'Backups' }));
    let dlg = await screen.findByRole('dialog');
    expect(onLink).not.toHaveBeenCalled();
    await userEvent.click(within(dlg).getByRole('button', { name: 'Stay' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(onLink).not.toHaveBeenCalled();
    expect(here()).toBe(START);

    await userEvent.click(screen.getByRole('link', { name: 'Backups' }));
    dlg = await screen.findByRole('dialog');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Leave' }));
    // Leave lets the link's own navigation run (next/link's onClick).
    await waitFor(() => expect(onLink).toHaveBeenCalledOnce());
  });

  it('the guard confirm is the old words with Stay focused', async () => {
    renderGuard(<Page />);
    await userEvent.click(screen.getByRole('link', { name: 'Backups' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByRole('heading', { name: 'Leave Nextcloud · Family?' })).toBeTruthy();
    expect(dlg).toHaveTextContent('Its unsaved changes are lost.');
    const stay = within(dlg).getByRole('button', { name: 'Stay' });
    await waitFor(() => expect(document.activeElement).toBe(stay));
    // Leave is the red (danger) button.
    expect(within(dlg).getByRole('button', { name: 'Leave' }).className).toMatch(/danger/);
  });

  it('a clean page, a hash link, a new-tab link, a download or a modified click never asks', async () => {
    const onLink = vi.fn();
    renderGuard(<Page initialDirty={false} onLink={onLink} />);
    await userEvent.click(screen.getByRole('link', { name: 'Backups' }));
    expect(onLink).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
    cleanup();

    renderGuard(<Page onLink={onLink} />);
    const noDefault = (el: HTMLElement, init: MouseEventInit = {}) => {
      const ev = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
      // jsdom doesn't navigate: stop it from logging "not implemented".
      document.addEventListener('click', (e) => e.preventDefault(), { once: true });
      el.dispatchEvent(ev);
    };
    noDefault(screen.getByRole('link', { name: 'Top' }));
    noDefault(screen.getByRole('link', { name: 'Audit' }));
    noDefault(screen.getByRole('link', { name: 'File' }));
    noDefault(screen.getByRole('link', { name: 'Backups' }), { metaKey: true });
    noDefault(screen.getByRole('link', { name: 'Backups' }), { ctrlKey: true });
    noDefault(screen.getByRole('link', { name: 'Backups' }), { shiftKey: true });
    noDefault(screen.getByRole('link', { name: 'Backups' }), { button: 1 });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a source that turns clean or unmounts no longer asks', async () => {
    const onLink = vi.fn();
    const { unmount } = renderGuard(<Page onLink={onLink} />);
    await userEvent.click(screen.getByRole('button', { name: 'Clean' }));
    await userEvent.click(screen.getByRole('link', { name: 'Backups' }));
    expect(onLink).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
    unmount();

    // Unmounted while dirty: the provider forgets it.
    function Host() {
      const [show, setShow] = React.useState(true);
      return (
        <>
          {show && <Source />}
          <button type="button" onClick={() => setShow(false)}>
            Hide
          </button>
          <a href="/doctor/" onClick={(e) => e.preventDefault()}>
            Doctor
          </a>
        </>
      );
    }
    function Source() {
      useLeaveGuard('expert', true, 'Samba');
      return null;
    }
    renderGuard(<Host />);
    await userEvent.click(screen.getByRole('button', { name: 'Hide' }));
    await userEvent.click(screen.getByRole('link', { name: 'Doctor' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the missing-instance page clears every source (useClearLeaveGuards)', async () => {
    const onLink = vi.fn();
    renderGuard(<Page onLink={onLink} />);
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
    await userEvent.click(screen.getByRole('link', { name: 'Backups' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onLink).toHaveBeenCalledOnce();
  });

  it('useGuardedNavigate asks while dirty and pushes on Leave only', async () => {
    renderGuard(<Page />);
    await userEvent.click(screen.getByRole('button', { name: 'Go apps' }));
    let dlg = await screen.findByRole('dialog');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Stay' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(push).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Go apps' }));
    dlg = await screen.findByRole('dialog');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(push).toHaveBeenCalledExactlyOnceWith('/apps/'));

    push.mockReset();
    await userEvent.click(screen.getByRole('button', { name: 'Clean' }));
    await userEvent.click(screen.getByRole('button', { name: 'Go apps' }));
    expect(push).toHaveBeenCalledExactlyOnceWith('/apps/');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('leave guard asks on popstate and restores the URL on Stay', async () => {
    // Another listener on window (next's router) must not see a stopped pop.
    const router = vi.fn();
    window.addEventListener('popstate', router);
    try {
      renderGuard(<Page />);
      // Back: the browser has already moved to the previous entry.
      act(() => {
        window.history.replaceState(null, '', '/apps/');
        window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
      });
      let dlg = await screen.findByRole('dialog');
      expect(router).not.toHaveBeenCalled();
      const pushState = vi.spyOn(window.history, 'pushState');
      await userEvent.click(within(dlg).getByRole('button', { name: 'Stay' }));
      await waitFor(() => expect(here()).toBe(START));
      expect(pushState).toHaveBeenCalledOnce();
      expect(router).not.toHaveBeenCalled();

      // Leave: the pop goes on to the router.
      act(() => {
        window.history.replaceState(null, '', '/apps/');
        window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
      });
      dlg = await screen.findByRole('dialog');
      await userEvent.click(within(dlg).getByRole('button', { name: 'Leave' }));
      await waitFor(() => expect(router).toHaveBeenCalledOnce());
      expect(here()).toBe('/apps/');
    } finally {
      window.removeEventListener('popstate', router);
    }
  });

  it('a pop on a clean page goes straight through', async () => {
    const router = vi.fn();
    window.addEventListener('popstate', router);
    try {
      renderGuard(<Page initialDirty={false} />);
      act(() => {
        window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
      });
      expect(router).toHaveBeenCalledOnce();
      expect(screen.queryByRole('dialog')).toBeNull();
    } finally {
      window.removeEventListener('popstate', router);
    }
  });

  it('beforeunload is prevented only while dirty', async () => {
    renderGuard(<Page />);
    const ask = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(ask);
    expect(ask.defaultPrevented).toBe(true);

    await userEvent.click(screen.getByRole('button', { name: 'Clean' }));
    const quiet = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(quiet);
    expect(quiet.defaultPrevented).toBe(false);
  });
});
