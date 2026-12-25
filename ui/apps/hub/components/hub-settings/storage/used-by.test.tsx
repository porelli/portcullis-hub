/**
 * Plan 7c Task 4: <UsedBy> (was web/folders.js usedByHtml;
 * TestFolderUsedByReadOnly, case for case): the edited folder's uses, read
 * only, each linking to that app's Settings; no uses → how to use it.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES } from '../../../test/test-render';
import { NO_USES_TEXT } from '../../../lib/hub-settings/storage/model';
import { UsedBy, USED_BY_NOTE, settingsHref } from './used-by';
import { folder } from './test-helpers';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const used = folder({
  id: 'family',
  uses: [
    {
      instance: 'samba',
      key: 'shares/aaaaaaaa/folder',
      label: 'Shared folders › Family › Folder',
      subpath: 'kids',
      access: 'write',
      declared: true,
      read_only: false,
    },
    {
      instance: 'jellyfin',
      key: 'libraries/bbbbbbbb/folder',
      label: 'Libraries › Films › Folder',
      subpath: '',
      access: 'read',
      declared: true,
      read_only: true,
    },
  ],
});

describe('<UsedBy>', () => {
  it("uses are read only and link to each app's Settings", async () => {
    const onGo = vi.fn();
    const { container } = render(<UsedBy folder={used} onGo={onGo} />);
    expect(container.textContent).toContain('Used by');
    expect(container.textContent).toContain(USED_BY_NOTE);
    expect(USED_BY_NOTE).toBe('To change or remove a use, open that app’s Settings.');

    const lines = [...container.querySelectorAll<HTMLElement>('[data-fd-use]')];
    expect(lines.map((l) => l.getAttribute('data-fd-use'))).toEqual(['samba/shares/aaaaaaaa/folder', 'jellyfin/libraries/bbbbbbbb/folder']);
    const [samba, jelly] = lines as [HTMLElement, HTMLElement];
    const sl = samba.querySelector<HTMLAnchorElement>('a[data-fd-goto]')!;
    expect(sl.textContent).toBe('samba');
    // The export has trailingSlash (next.config); the test's Link drops the "/" before "?".
    expect(settingsHref('samba')).toBe('/apps/instance/?id=samba&tab=settings');
    expect(sl.getAttribute('href')).toMatch(/^\/apps\/instance\/?\?id=samba&tab=settings$/);
    expect(samba.textContent).toContain('Shared folders › Family › Folder');
    expect(samba.querySelector('code')?.textContent).toBe('kids');
    expect(samba.textContent).toContain('(read/write)');
    const jl = jelly.querySelector<HTMLAnchorElement>('a[data-fd-goto]')!;
    expect(jl.getAttribute('href')).toMatch(/^\/apps\/instance\/?\?id=jellyfin&tab=settings$/);
    expect(jelly.textContent).toContain('Libraries › Films › Folder');
    expect(jelly.textContent).toContain('(read-only)');
    expect(jelly.querySelector('code')).toBeNull();

    for (const html of [container.innerHTML]) {
      expect(html).not.toContain('<input');
      expect(html).not.toContain('data-fd-tick');
      expect(html).not.toContain('allow writing');
      expect(html).not.toContain('Ticking');
    }
    expect(container.querySelector('input, select, textarea, button')).toBeNull();
    expect(container.querySelector('[data-fd-usedby-none]')).toBeNull();

    // A link closes the sheet first (the navigation itself is the link's).
    document.addEventListener('click', (e) => e.preventDefault(), { once: true });
    await userEvent.click(sl);
    expect(onGo).toHaveBeenCalledTimes(1);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('no uses: the text and no link', async () => {
    const { container } = render(<UsedBy folder={folder({ id: 'empty', uses: [] })} />);
    const none = container.querySelector('[data-fd-usedby-none]')!;
    expect(none.textContent).toBe(NO_USES_TEXT);
    expect(container.textContent).toContain('No app uses this folder yet');
    expect(container.querySelector('a')).toBeNull();
    expect(container.innerHTML).not.toContain('/apps/');
    expect(container.querySelector('input')).toBeNull();
    expect(container.innerHTML).not.toContain('allow writing');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('a hostile instance id is text and stays in its link', () => {
    const f = folder({
      uses: [{ instance: 'a&b <x>', key: 'k', label: '<b>L</b>', subpath: '', access: 'read', declared: true, read_only: true }],
    });
    const { container } = render(<UsedBy folder={f} />);
    const a = container.querySelector('a[data-fd-goto]')!;
    expect(a.textContent).toBe('a&b <x>');
    expect(a.getAttribute('href')).toMatch(/^\/apps\/instance\/?\?id=a%26b%20%3Cx%3E&tab=settings$/);
    expect(container.querySelector('b')).toBeNull();
    expect(container.textContent).toContain('<b>L</b>');
  });
});
