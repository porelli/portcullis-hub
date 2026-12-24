/**
 * Plan 5 Task 12: <ByApp> (web/usage.js appsTableHtml, groupRowHtml,
 * containerRowsHtml; usage.html's By app frames): sortable header buttons
 * with aria-sort, the caret that opens an app's containers, the status
 * words under the name, the memory bars and "≥" lower bounds, done job
 * rows dimmed with data-usage-job; below md one card per app with a
 * "Sort by" select.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES, linkHref, stubWide } from '../../test/test-render';
import { pageView } from '../../test/fixtures/usage-page';
import { ByApp } from './by-app';

afterEach(() => {
  cleanup();
});

const txt = (n: Element | null | undefined) => (n?.textContent || '').replace(/\s+/g, ' ').trim();
const groupRows = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[data-usage-row]')];
const names = (c: HTMLElement) => groupRows(c).map((r) => txt(r.querySelector('[data-usage-name]')));
const row = (c: HTMLElement, key: string) => groupRows(c).find((r) => r.getAttribute('data-usage-row') === key)!;

const FOOT =
  '“not measured” means the Hub has no figure; “≥” marks a lower bound. Memory bars turn amber at 80 % and red at 90 % of the limit; grey means no limit (against the host\'s memory).';

describe('<ByApp>', () => {
  it('sort, caret, status words, bars and lower bounds', async () => {
    stubWide(true);
    const user = userEvent.setup();
    const { container } = render(<ByApp view={pageView()} />);

    // The header: one sort button per column; App ascending to start.
    const sorts = [...container.querySelectorAll<HTMLButtonElement>('button[data-usage-sort]')];
    expect(sorts.map((b) => [b.getAttribute('data-usage-sort'), b.textContent!.replace(/[▲▼]/g, '').trim()])).toEqual([
      ['name', 'App'],
      ['cpu', 'CPU'],
      ['mem', 'Memory'],
      ['net', 'Net ↓/↑'],
      ['blk', 'Disk IO r/w'],
      ['pids', 'PIDs'],
    ]);
    const sortOf = (k: string) => container.querySelector(`button[data-usage-sort="${k}"]`)!.closest('th')!.getAttribute('aria-sort');
    expect(['name', 'cpu', 'mem'].map(sortOf)).toEqual(['ascending', 'none', 'none']);
    // Apps by name, then the projects Portcullis doesn't manage, then core.
    expect(names(container)).toEqual([
      'Gitea',
      'Immich',
      'Jellyfin',
      'Nextcloud · Family',
      'Paperless',
      'Vaultwarden',
      'Wiki',
      'old-wordpress',
      'Portcullis core',
    ]);

    // CPU: highest first, then again lowest first.
    await user.click(screen.getByRole('button', { name: 'CPU' }));
    expect(sortOf('cpu')).toBe('descending');
    expect(sortOf('name')).toBe('none');
    expect(names(container).slice(0, 7)).toEqual(['Nextcloud · Family', 'Immich', 'Jellyfin', 'Paperless', 'Vaultwarden', 'Gitea', 'Wiki']);
    await user.click(screen.getByRole('button', { name: 'CPU' }));
    expect(sortOf('cpu')).toBe('ascending');
    expect(names(container)[6]).toBe('Nextcloud · Family');
    await user.click(screen.getByRole('button', { name: 'App' }));
    expect(sortOf('name')).toBe('ascending');

    // The name links to the app's Usage tab; the template beside it; an unknown project says so.
    const nc = row(container, 'app:nextcloud-family');
    expect(linkHref(within(nc).getByRole('link', { name: 'Nextcloud · Family' }))).toBe('/apps/instance/?id=nextcloud-family&tab=usage');
    expect(txt(nc.querySelector('[data-usage-tmpl]'))).toBe('nextcloud');
    expect(txt(row(container, 'unknown:old-wordpress').querySelector('[data-usage-tmpl]'))).toBe('not managed by Portcullis');
    expect(within(row(container, 'core')).queryByRole('link')).toBeNull();

    // The status words under the name.
    const status = (key: string) => txt(row(container, key).querySelector('[data-usage-status]'));
    expect(status('app:nextcloud-family')).toBe('running · 3 setup jobs done');
    expect(status('app:paperless')).toBe('setup job failed migrate.1 exited 1');
    expect(status('app:gitea')).toBe("not measured the engine didn't answer for this project");
    expect(status('app:wiki')).toBe('stopped');

    // The figures: bars against the limit, "≥" on a partial total, "not measured" when null.
    const cells = (key: string) => [...row(container, key).querySelectorAll('td')].slice(1).map(txt);
    expect(cells('app:nextcloud-family')).toEqual(['0.62 CPU 8 %', '2.6 GiB / 4.0 GiB 65 %', '↓ 1.2 MiB/s↑ 610 KiB/s', 'r 1.1 MiB/sw 980 KiB/s', '143 / 2048']);
    expect(cells('app:paperless')).toEqual(['≥ 0.05 CPU 1 %', '≥ 610 MiB / 2.0 GiB 30 %', '↓ ≥ 2.0 KiB/s↑ ≥ 1.0 KiB/s', 'not measured', '≥ 22']);
    expect(cells('app:gitea')).toEqual(['not measured', 'not measured', 'not measured', 'not measured', 'not measured']);
    expect(cells('app:jellyfin')[1]).toBe('1.4 GiB no limit');
    const bar = (key: string) => row(container, key).querySelector('svg.usage-bar')!;
    expect(bar('app:nextcloud-family').getAttribute('class')).toBe('usage-bar usage-bar-ok');
    expect(bar('app:immich').getAttribute('class')).toBe('usage-bar usage-bar-warn');
    expect(bar('app:vaultwarden').getAttribute('class')).toBe('usage-bar usage-bar-bad');
    expect(bar('app:jellyfin').getAttribute('class')).toBe('usage-bar usage-bar-none');
    expect(bar('app:nextcloud-family').querySelector('.usage-bar-fill')!.getAttribute('width')).toBe('65.0');

    // The caret opens the app's containers; the done job row is dimmed and marked.
    const caret = container.querySelector<HTMLButtonElement>('button[data-usage-toggle="app:nextcloud-family"]')!;
    expect(caret.getAttribute('aria-expanded')).toBe('false');
    expect(caret.getAttribute('aria-label')).toBe('Containers of Nextcloud · Family');
    expect(container.querySelector('[data-usage-crow]')).toBeNull();
    await user.click(caret);
    expect(caret.getAttribute('aria-expanded')).toBe('true');
    const crows = [...container.querySelectorAll<HTMLElement>('tr[data-usage-crow]')];
    expect(crows.map((r) => txt(r.querySelector('td')))).toEqual(['app.1 running', 'db.1 running', 'setup ×3 setup job done']);
    const setup = crows[2]!;
    expect(setup.getAttribute('data-usage-job')).toBe('done');
    expect(setup.hasAttribute('data-usage-dim')).toBe(true);
    expect([...setup.querySelectorAll('td')].slice(1).map(txt)).toEqual(['—', '—', '—', '—', '—']);
    expect(crows[0]!.hasAttribute('data-usage-job')).toBe(false);
    expect([...crows[0]!.querySelectorAll('td')].slice(1).map(txt)[0]).toBe('0.41 CPU 10 %');
    // A failed job: marked, not dimmed.
    await user.click(container.querySelector<HTMLButtonElement>('button[data-usage-toggle="app:paperless"]')!);
    const failed = container.querySelector<HTMLElement>('tr[data-usage-job="failed"]')!;
    expect(txt(failed.querySelector('td'))).toBe('migrate.1 setup job failed exited 1');
    expect(failed.hasAttribute('data-usage-dim')).toBe(false);
    // The caret again closes it.
    await user.click(caret);
    expect(caret.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('[data-usage-job="done"]')).toBeNull();

    expect(txt(container.querySelector('[data-usage-foot]'))).toBe(FOOT);
    expect(container.querySelector('[style]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('phone cards with Sort by', async () => {
    stubWide(false);
    const user = userEvent.setup();
    const { container } = render(<ByApp view={pageView()} />);
    expect(container.querySelector('table')).toBeNull();
    expect(container.querySelector('[data-usage-sort]')).toBeNull();
    const select = screen.getByLabelText<HTMLSelectElement>('Sort by');
    expect([...select.options].map((o) => [o.value, o.textContent])).toEqual([
      ['name:asc', 'App, A to Z'],
      ['name:desc', 'App, Z to A'],
      ['cpu:desc', 'CPU, highest first'],
      ['cpu:asc', 'CPU, lowest first'],
      ['mem:desc', 'Memory, highest first'],
      ['mem:asc', 'Memory, lowest first'],
      ['net:desc', 'Net ↓/↑, highest first'],
      ['net:asc', 'Net ↓/↑, lowest first'],
      ['blk:desc', 'Disk IO r/w, highest first'],
      ['blk:asc', 'Disk IO r/w, lowest first'],
      ['pids:desc', 'PIDs, highest first'],
      ['pids:asc', 'PIDs, lowest first'],
    ]);
    expect(select.value).toBe('name:asc');
    expect(names(container)[0]).toBe('Gitea');
    await user.selectOptions(select, 'mem:desc');
    expect(names(container)).toEqual([
      'Immich',
      'Nextcloud · Family',
      'Jellyfin',
      'Vaultwarden',
      'Paperless',
      'Gitea',
      'Wiki',
      'old-wordpress',
      'Portcullis core',
    ]);

    // A card: its name, status words and figures as label/value pairs.
    const nc = row(container, 'app:nextcloud-family');
    expect(nc.tagName).toBe('LI');
    expect(txt(nc.querySelector('[data-usage-status]'))).toBe('running · 3 setup jobs done');
    expect([...nc.querySelectorAll('dt')].map(txt)).toEqual(['CPU', 'Memory', 'Net ↓/↑', 'Disk IO r/w', 'PIDs']);
    expect(txt(nc.querySelector('dd'))).toBe('0.62 CPU 8 %');
    // Its caret opens the containers as lines.
    const caret = nc.querySelector<HTMLButtonElement>('button[data-usage-toggle="app:nextcloud-family"]')!;
    await user.click(caret);
    expect(caret.getAttribute('aria-expanded')).toBe('true');
    const lines = [...nc.querySelectorAll<HTMLElement>('[data-usage-crow]')];
    expect(lines.map(txt)).toEqual(['app.1 running 0.41 CPU · 1.4 GiB / 2.0 GiB', 'db.1 running 0.18 CPU · 1.1 GiB / 2.0 GiB', 'setup ×3 setup job done']);
    expect(lines[2]!.getAttribute('data-usage-job')).toBe('done');
    expect(lines[2]!.hasAttribute('data-usage-dim')).toBe(true);
    expect(txt(container.querySelector('[data-usage-foot]'))).toBe(FOOT);
    expect(container.querySelector('[style]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
