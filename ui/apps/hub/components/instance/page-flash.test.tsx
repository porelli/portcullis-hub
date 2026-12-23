import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { act, screen, cleanup, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { InstancePage } from './instance-page';
import { usePageFlash, type PageFlash } from './page-flash';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { FAMILY } from '../../test/fixtures/instance';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const q = (sel: string) => document.querySelector<HTMLElement>(sel);
const find = (sel: string) =>
  waitFor(() => {
    const el = q(sel);
    if (!el) throw new Error('no ' + sel);
    return el;
  });

interface Handle {
  store: PageFlash;
  show(on: boolean): void;
}

/** Exposes the flash store, and mounts the page while shown. */
function Harness({ start, onReady }: { start: boolean; onReady: (h: Handle) => void }) {
  const store = usePageFlash();
  const [shown, show] = React.useState(start);
  React.useEffect(() => onReady({ store, show }), [store, onReady]);
  return shown ? <InstancePage id={FAMILY} tab={null} /> : null;
}

/** A Harness and its handle once mounted. */
function harness() {
  const h: { current: Handle | null } = { current: null };
  const onReady = (x: Handle) => {
    h.current = x;
  };
  return { h, onReady };
}

const WARNINGS = [
  'The office container restarted 3 times while starting: check its Logs.',
  'Group admin_nextcloud-family was created empty: add people on People.',
];

describe('page flash', () => {
  it('page flash shows once', async () => {
    servePage();
    const { h, onReady } = harness();
    const view = renderPage(<Harness start={false} onReady={onReady} />);
    await waitFor(() => expect(h.current).toBeTruthy());
    act(() => h.current!.store.set(FAMILY, { text: 'Nextcloud · Family is set up and running.', warnings: WARNINGS }));
    // Another instance's flash is not this page's.
    act(() => h.current!.store.set('immich', { text: 'Immich is set up.' }));

    act(() => h.current!.show(true));
    const flash = await find('[data-page-flash]');
    expect(flash).toHaveTextContent('Nextcloud · Family is set up and running.');
    expect([...flash.querySelectorAll('li')].map((li) => li.textContent)).toEqual(WARNINGS);
    expect(flash).not.toHaveTextContent('Immich');
    // Under the header, before the tabs.
    await find('[role="tablist"]');
    const head = q('[data-page-head]')!;
    expect(head.compareDocumentPosition(flash) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(flash.compareDocumentPosition(q('[role="tablist"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      (await axe(view.container, { rules: { ...AXE_RULES.rules, 'heading-order': { enabled: false } } })).violations
    ).toEqual([]);

    // A second mount of the page shows none: it was taken.
    act(() => h.current!.show(false));
    await act(async () => {}); // the admin goes elsewhere: a later tick
    expect(q('[data-page-head]')).toBeNull();
    act(() => h.current!.show(true));
    await find('[data-page-head]');
    await new Promise((r) => setTimeout(r, 20));
    expect(q('[data-page-flash]')).toBeNull();
    // Nothing went to storage.
    expect(window.sessionStorage.length + window.localStorage.length).toBe(0);
  });

  it('a flash set while the page shows appears at once', async () => {
    servePage();
    const { h, onReady } = harness();
    renderPage(<Harness start onReady={onReady} />);
    await find('[data-page-head]');
    expect(q('[data-page-flash]')).toBeNull();
    act(() => h.current!.store.set(FAMILY, { text: 'Started.' }));
    expect(await screen.findByText('Started.')).toBeTruthy();
    // Shown while it is open, gone after it: the next visit shows none.
    act(() => h.current!.show(false));
    await act(async () => {}); // the admin goes elsewhere: a later tick
    act(() => h.current!.show(true));
    await find('[data-page-head]');
    await new Promise((r) => setTimeout(r, 20));
    expect(q('[data-page-flash]')).toBeNull();
  });

  it('Strict Mode’s unmount-and-mount keeps the flash', async () => {
    servePage();
    const { h, onReady } = harness();
    renderPage(
      <React.StrictMode>
        <Harness start={false} onReady={onReady} />
      </React.StrictMode>
    );
    await waitFor(() => expect(h.current).toBeTruthy());
    act(() => h.current!.store.set(FAMILY, { text: 'Set up.' }));
    act(() => h.current!.show(true));
    await find('[data-page-head]');
    await new Promise((r) => setTimeout(r, 20));
    expect(q('[data-page-flash]')).toHaveTextContent('Set up.');
  });
});
