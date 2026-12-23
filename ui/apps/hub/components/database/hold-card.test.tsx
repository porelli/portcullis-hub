import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { HoldCard } from './hold-card';
import { DB_PENDING, family } from './test-fixtures';
import { renderPage, servePage } from '../../test/instance-render';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { FAMILY } from '../../test/fixtures/instance';
import { IMPERSONATING, json, makeSession } from '../../../../packages/ui/test/session-fixture';
import { READ_ONLY_REASON } from '@portcullis/ui';

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const held = family([{ ...DB_PENDING, status: 'failed', upgradable: false, reason: 'restore the backup it names' }]);

describe('<HoldCard>', () => {
  it('hold release asks for the id and posts {confirm}', async () => {
    const sent = servePage({
      routes: {
        [`POST /api/instances/${FAMILY}/db-hold/release`]: () => json({ databases: [], released: true }),
      },
    });
    const { container } = renderPage(<HoldCard inst={held} />);
    const card = await waitFor(() => {
      const c = q('[data-dbup-hold]');
      expect(c).toBeTruthy();
      return c!;
    });
    // data-dbup-hold-id was the old typed input's hook (web/dbupgrade.js:43). The
    // typing moved into typedConfirm's #cf-typed (below), so the hook now marks
    // the card, its value the held instance's id: it is on no input.
    expect(card.getAttribute('data-dbup-hold-id')).toBe(FAMILY);
    expect(document.querySelectorAll('[data-dbup-hold-id]')).toHaveLength(1);
    expect(card.tagName).toBe('DIV');
    expect(card.textContent).toContain('The last upgrade failed and was rolled back: the instance is held');
    expect(card.textContent).toContain('Only once the data is right again (a backup restored): the instance can then start.');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    await userEvent.click(q('[data-dbup-release]')!);
    const input = await waitFor(() => {
      const i = q<HTMLInputElement>('#cf-typed');
      expect(i).toBeTruthy();
      return i!;
    });
    const approve = q<HTMLButtonElement>('#cf-approve')!;
    expect(approve.disabled).toBe(true);
    await userEvent.type(input, FAMILY + ' ');
    expect(approve.disabled).toBe(true);
    await userEvent.clear(input);
    await userEvent.type(input, FAMILY);
    expect(approve.disabled).toBe(false);
    await userEvent.click(approve);
    await waitFor(() => expect(sent.some((s) => s.method === 'POST')).toBe(true));
    expect(sent.filter((s) => s.method === 'POST')).toEqual([
      { method: 'POST', path: `/api/instances/${FAMILY}/db-hold/release`, query: '', body: { confirm: FAMILY } },
    ]);
    expect(await screen.findByText(`Hold of ${FAMILY} released`)).toBeTruthy();
  });

  it('a refused release stays in the dialog', async () => {
    servePage({
      routes: {
        [`POST /api/instances/${FAMILY}/db-hold/release`]: () => json({ error: `${FAMILY} isn't held` }, 409),
      },
    });
    renderPage(<HoldCard inst={held} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Release the hold' }));
    await userEvent.type(await waitFor(() => q<HTMLInputElement>('#cf-typed')!), FAMILY);
    await userEvent.click(q('#cf-approve')!);
    expect(await screen.findByText(`${FAMILY} isn't held`)).toBeTruthy();
    expect(q('#cf-typed')).toBeTruthy();
  });

  it('impersonating: Release the hold is disabled with the reason', async () => {
    servePage({ session: makeSession({ impersonation: IMPERSONATING }) });
    renderPage(<HoldCard inst={held} />);
    await waitFor(() => expect(q<HTMLButtonElement>('[data-dbup-release]')!.disabled).toBe(true));
    expect(q('[data-dbup-hold]')!.textContent).toContain(READ_ONLY_REASON);
  });
});
