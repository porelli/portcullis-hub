import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { DatabaseTab } from './database-tab';
import { DB_PENDING, REDIS, family, preview } from './test-fixtures';
import { renderPage, servePage } from '../../test/instance-render';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { FAMILY } from '../../test/fixtures/instance';
import { IMPERSONATING, json, makeSession } from '../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeEach(() => stubWide(true));

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const cells = (service: string) =>
  [...document.querySelectorAll(`[data-dbup-row="${service}"] td`)].map((td) => td.textContent);

function serve(session = makeSession()) {
  return servePage({
    session,
    routes: { [`GET /api/instances/${FAMILY}/db-upgrade`]: () => json(preview()) },
  });
}

async function section() {
  await waitFor(() => expect(q('[data-dbup-section]')).toBeTruthy());
  return q('[data-dbup-section]')!;
}

describe('<DatabaseTab>', () => {
  it('database card rows and words', async () => {
    serve();
    const { container } = renderPage(
      <DatabaseTab inst={family([{ ...DB_PENDING, reason: '<i>the app runs pinned</i>' }, REDIS])} />
    );
    await section();
    expect(cells('db')).toEqual(['db', 'PostgreSQL', '16', '17', 'upgrade available<i>the app runs pinned</i>']);
    expect(cells('redis')).toEqual(['redis', 'redis', '—', '7', 'up to date']);
    // Server text is text, never markup.
    expect(container.querySelector('i')).toBeNull();
    expect(q('[data-dbup-open]')!.textContent).toBe('Upgrade the database…');
    expect(q('[data-dbup-hold]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Opening shows the panel below the table, in data-dbup-box.
    await userEvent.click(q('[data-dbup-open]')!);
    await waitFor(() => expect(q('[data-dbup-box] [data-dbup-dialog]')).toBeTruthy());
    await userEvent.click(q('[data-dbup-cancel]')!);
    await waitFor(() => expect(q('[data-dbup-dialog]')).toBeNull());
    cleanup();

    // Nothing upgradable: no button; a failed rollback: the hold.
    serve();
    renderPage(<DatabaseTab inst={family([{ ...DB_PENDING, status: 'failed', upgradable: false }])} />);
    await section();
    expect(q('[data-dbup-open]')).toBeNull();
    expect(q('[data-dbup-hold]')).toBeTruthy();
    expect(cells('db')[4]).toBe('rollback failed');
  });

  it('phone: rows as cards', async () => {
    stubWide(false);
    serve();
    const { container } = renderPage(<DatabaseTab inst={family()} />);
    await section();
    const card = q('[data-dbup-row="db"]')!;
    expect(card.tagName).not.toBe('TR');
    expect(card.textContent).toContain('db · PostgreSQL');
    expect(card.textContent).toContain('upgrade available');
    expect(card.textContent).toContain('data 16 → template 17');
    expect(q('[data-dbup-row="redis"]')!.textContent).toContain('data — → template 7');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('impersonating: Upgrade the database… still opens the read-only preview; Upgrade now is disabled', async () => {
    serve(makeSession({ impersonation: IMPERSONATING }));
    renderPage(<DatabaseTab inst={family()} />);
    await section();
    await userEvent.click(q('[data-dbup-open]')!);
    await waitFor(() => expect(q('[data-dbup-dialog]')).toBeTruthy());
    expect(q<HTMLButtonElement>('[data-dbup-go]')!.disabled).toBe(true);
    expect(q('[data-dbup-dialog]')!.textContent).toContain('Read-only while impersonating');
  });
});
