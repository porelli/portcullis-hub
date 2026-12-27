import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfirmProvider } from '../confirm-dialog';
import { LeaveGuardProvider, useClearLeaveGuards, useGuardedNavigate, useLeaveAsk, useLeaveGuard } from './leave-guard';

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

    onLink.mockReset();
    renderGuard(<Page onLink={onLink} />);
    /** Clicks el; true when the click reached el with its default intact. */
    const reached = (el: HTMLElement, init: MouseEventInit = {}) => {
      const ev = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
      let intact = false;
      el.addEventListener(
        'click',
        (e) => {
          intact = !e.defaultPrevented;
          // jsdom doesn't navigate: stop it from logging "not implemented".
          e.preventDefault();
        },
        { once: true }
      );
      el.dispatchEvent(ev);
      return intact;
    };
    expect(reached(screen.getByRole('link', { name: 'Top' }))).toBe(true);
    expect(reached(screen.getByRole('link', { name: 'Audit' }))).toBe(true);
    expect(reached(screen.getByRole('link', { name: 'File' }))).toBe(true);
    const backups = screen.getByRole('link', { name: 'Backups' });
    expect(reached(backups, { metaKey: true })).toBe(true);
    expect(reached(backups, { ctrlKey: true })).toBe(true);
    expect(reached(backups, { shiftKey: true })).toBe(true);
    expect(reached(backups, { button: 1 })).toBe(true);
    // The page's own handler (next/link's) saw every modified click.
    expect(onLink).toHaveBeenCalledTimes(4);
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

  it('a router listener added before the provider mounts never sees a stopped pop', async () => {
    // Chromium runs a window's listeners in the order they were added, capture
    // or not, and the Next router adds its own before the shell mounts the
    // provider: a capture listener added at that point is the earlier one.
    const router = vi.fn();
    window.addEventListener('popstate', router, true);
    try {
      renderGuard(<Page />);
      act(() => {
        window.history.replaceState(null, '', '/apps/');
        window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
      });
      const dlg = await screen.findByRole('dialog');
      expect(router).not.toHaveBeenCalled();
      await userEvent.click(within(dlg).getByRole('button', { name: 'Leave' }));
      await waitFor(() => expect(router).toHaveBeenCalledOnce());
    } finally {
      window.removeEventListener('popstate', router, true);
    }
  });

  it('a re-evaluated module (a hot reload) adds no second popstate listener', async () => {
    const add = vi.spyOn(window, 'addEventListener');
    try {
      vi.resetModules();
      await import('./leave-guard');
      expect(add.mock.calls.filter((c) => c[0] === 'popstate')).toEqual([]);
    } finally {
      add.mockRestore();
    }
  });

  it('a Back while the link dialog is open keeps the URL on Stay; Leave still follows the link', async () => {
    const router = vi.fn();
    window.addEventListener('popstate', router);
    try {
      const onLink = vi.fn();
      renderGuard(<Page onLink={onLink} />);
      await userEvent.click(screen.getByRole('link', { name: 'Backups' }));
      let dlg = await screen.findByRole('dialog');
      act(() => {
        window.history.replaceState(null, '', '/apps/');
        window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
      });
      // Undone at once: the URL is the page's while the dialog is open.
      expect(here()).toBe(START);
      expect(router).not.toHaveBeenCalled();
      expect(screen.getAllByRole('dialog')).toHaveLength(1);
      await userEvent.click(within(dlg).getByRole('button', { name: 'Stay' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(here()).toBe(START);
      expect(onLink).not.toHaveBeenCalled();

      await userEvent.click(screen.getByRole('link', { name: 'Backups' }));
      dlg = await screen.findByRole('dialog');
      act(() => {
        window.history.replaceState(null, '', '/apps/');
        window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
      });
      await userEvent.click(within(dlg).getByRole('button', { name: 'Leave' }));
      await waitFor(() => expect(onLink).toHaveBeenCalledOnce());
      expect(router).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('popstate', router);
    }
  });

  it('a second navigate call while the dialog is open opens no second dialog', async () => {
    renderGuard(<Page />);
    await userEvent.click(screen.getByRole('button', { name: 'Go apps' }));
    const dlg = await screen.findByRole('dialog');
    // A second call (not a click: the modal dialog blocks pointer events).
    act(() => {
      screen.getByRole('button', { name: 'Go apps', hidden: true }).click();
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('dialog')).toBe(dlg);
    await userEvent.click(within(dlg).getByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(push).toHaveBeenCalledExactlyOnceWith('/apps/'));
  });

  it('Stay after a pop restores the URL a router.replace moved to', async () => {
    renderGuard(<Page />);
    // An unguarded router.replace while dirty (no source re-render): the
    // next guarded click snaps the page's URL.
    act(() => window.history.replaceState(null, '', START + '&opt=a'));
    await userEvent.click(screen.getByRole('link', { name: 'Backups' }));
    const dlg = await screen.findByRole('dialog');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Stay' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    act(() => {
      window.history.replaceState(null, '', '/apps/');
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    });
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Stay' }));
    await waitFor(() => expect(here()).toBe(START + '&opt=a'));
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

  it('useLeaveAsk asks while dirty, resolves the answer, and is true outside a provider', async () => {
    const answers: boolean[] = [];
    function Switch() {
      const ask = useLeaveAsk();
      return (
        <button type="button" onClick={() => void ask().then((ok) => answers.push(ok))}>
          Switch
        </button>
      );
    }
    renderGuard(
      <>
        <Page />
        <Switch />
      </>
    );
    await userEvent.click(screen.getByRole('button', { name: 'Switch' }));
    let dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByRole('heading', { name: 'Leave Nextcloud · Family?' })).toBeTruthy();
    await userEvent.click(within(dlg).getByRole('button', { name: 'Stay' }));
    await waitFor(() => expect(answers).toEqual([false]));
    expect(here()).toBe(START);

    await userEvent.click(screen.getByRole('button', { name: 'Switch' }));
    dlg = await screen.findByRole('dialog');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(answers).toEqual([false, true]));

    // Clean: no dialog.
    await userEvent.click(screen.getByRole('button', { name: 'Clean' }));
    await userEvent.click(screen.getByRole('button', { name: 'Switch' }));
    await waitFor(() => expect(answers).toEqual([false, true, true]));
    expect(screen.queryByRole('dialog')).toBeNull();
    cleanup();

    render(<Switch />);
    await userEvent.click(screen.getByRole('button', { name: 'Switch' }));
    await waitFor(() => expect(answers).toEqual([false, true, true, true]));
  });

  it('a source with its own words asks in them, Leave not red', async () => {
    function Picks() {
      useLeaveGuard('group-picks', true, 'family', {
        title: 'Leave without adding frank?',
        body: 'frank is picked but not added to family yet.',
        leave: 'Leave without adding',
      });
      const nav = useGuardedNavigate();
      return (
        <button type="button" onClick={() => void nav('/apps/')}>
          Go apps
        </button>
      );
    }
    renderGuard(<Picks />);
    await userEvent.click(screen.getByRole('button', { name: 'Go apps' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByRole('heading', { name: 'Leave without adding frank?' })).toBeTruthy();
    expect(dlg).toHaveTextContent('frank is picked but not added to family yet.');
    const stay = within(dlg).getByRole('button', { name: 'Stay' });
    await waitFor(() => expect(document.activeElement).toBe(stay));
    const leave = within(dlg).getByRole('button', { name: 'Leave without adding' });
    expect(leave.className).not.toMatch(/danger/);
    await userEvent.click(leave);
    await waitFor(() => expect(push).toHaveBeenCalledExactlyOnceWith('/apps/'));
  });
});
