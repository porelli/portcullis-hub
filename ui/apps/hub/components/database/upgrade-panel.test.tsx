import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { DBUpgradePreview } from '@portcullis/api';
import { FreshAuthError, cancelFreshAuth, freshAuth } from '@portcullis/ui';
import { UpgradePanel } from './upgrade-panel';
import { PHRASE, PROOF, family, plan, preview } from './test-fixtures';
import { renderPage, servePage } from '../../test/instance-render';
import { AXE_RULES, recordFor, stubWide } from '../../test/test-render';
import { FAMILY } from '../../test/fixtures/instance';
import { json } from '../../../../packages/ui/test/session-fixture';

vi.mock('@portcullis/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@portcullis/ui')>()),
  freshAuth: vi.fn(),
  cancelFreshAuth: vi.fn(),
}));

const freshAuthMock = vi.mocked(freshAuth);
const cancelMock = vi.mocked(cancelFreshAuth);

beforeEach(() => {
  stubWide(true);
  freshAuthMock.mockReset();
  cancelMock.mockReset();
  freshAuthMock.mockResolvedValue({ kind: 'proof', proof: PROOF });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);

function serve(p: DBUpgradePreview = preview(), post?: () => Response) {
  return servePage({
    routes: {
      [`GET /api/instances/${FAMILY}/db-upgrade`]: () => json(p),
      [`POST /api/instances/${FAMILY}/db-upgrade`]: () =>
        post ? post() : json({ op_id: 'u1', op: 'db_upgrade', instance: FAMILY, poll: '' }, 202),
      [`GET /api/instances/${FAMILY}/op`]: () => json(recordFor(FAMILY, 'u1', 'db_upgrade')),
    },
  });
}

async function renderPanel(onClose = vi.fn()) {
  const r = renderPage(<UpgradePanel inst={family()} onClose={onClose} />);
  await waitFor(() => expect(q('[data-dbup-dialog]')).toBeTruthy());
  return { ...r, onClose };
}

const typed = () => q<HTMLInputElement>('#dbup-typed')!;
const go = () => q<HTMLButtonElement>('[data-dbup-go]')!;
const posts = (sent: ReturnType<typeof serve>) => sent.filter((s) => s.method === 'POST');

describe('<UpgradePanel>', () => {
  it('panel: plan, steps, backup choice, skip only when big', async () => {
    serve();
    const { container } = await renderPanel();
    const dlg = q('[data-dbup-dialog]')!;
    expect(dlg.textContent).toContain('db: PostgreSQL 16 → 17');
    expect(dlg.textContent).toContain('(pg_upgrade in pc-pgupgrade:16-to-17)');
    expect(dlg.textContent).not.toContain('sha256');
    expect(dlg.textContent).toContain("it can't be skipped and is kept afterwards");
    const radios = [...document.querySelectorAll<HTMLInputElement>('[data-dbup-backup]')];
    expect(radios.map((r) => [r.value, r.checked])).toEqual([
      ['instance', true],
      ['database', false],
    ]);
    expect(q('[data-dbup-skip]')).toBeTruthy();
    expect(dlg.textContent).toContain('Skip the data check (pg_amcheck) before and after');
    expect(dlg.textContent).toContain('Only for very big databases — a corruption would then go unnoticed.');
    const steps = [...document.querySelectorAll('[data-dbup-steps] li')];
    expect(steps.map((s) => s.textContent)).toEqual([
      'Stop the app and back it up',
      'Verify the backup',
      'Check the data',
      'Upgrade PostgreSQL 16 → 17',
      'Check the data again',
      'Start the app',
    ]);
    expect([...document.querySelectorAll('[data-dbup-steps] li[data-check]')].map((s) => s.textContent)).toEqual([
      'Check the data',
      'Check the data again',
    ]);
    // Skipping the check says so on its steps.
    await userEvent.click(q('[data-dbup-skip]')!);
    expect([...document.querySelectorAll('li[data-check]')].every((s) => s.textContent!.includes('skipped'))).toBe(true);
    expect(screen.getByText('A fresh sign-in with your security key follows.')).toBeTruthy();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // A small database, the whole instance only: neither the choice nor the skip.
    serve(preview({ backup_scopes: ['instance'], data_check_skippable: false, services: [plan({ helper: '', hops: [{ from: 16, to: 17, image: 'm' }] })] }));
    await renderPanel();
    expect(q('[data-dbup-backup]')).toBeNull();
    expect(q('[data-dbup-skip]')).toBeNull();
    expect(q('[data-dbup-dialog]')!.textContent).toContain("(the server's own upgrade)");
  });

  it('typed phrase exact match enables Upgrade now', async () => {
    serve();
    await renderPanel();
    expect(q('[data-dbup-typed-want]')!.textContent).toBe(PHRASE);
    expect(go().disabled).toBe(true);
    // Cancel comes first in the tab order.
    const buttons = [...q('[data-dbup-dialog]')!.querySelectorAll('button')];
    expect(buttons.indexOf(q('[data-dbup-cancel]')!)).toBeLessThan(buttons.indexOf(go()));
    expect(go().className).toContain('bg-danger');
    fireEvent.change(typed(), { target: { value: PHRASE + ' ' } });
    expect(go().disabled).toBe(true);
    fireEvent.change(typed(), { target: { value: PHRASE.toUpperCase() } });
    expect(go().disabled).toBe(true);
    fireEvent.change(typed(), { target: { value: PHRASE } });
    expect(go().disabled).toBe(false);
  });

  it('freshAuth is called synchronously in the click, then POST carries the proof and choices', async () => {
    const sent = serve();
    const { onClose } = await renderPanel();
    await userEvent.click(q('input[data-dbup-backup][value="database"]')!);
    await userEvent.click(q('[data-dbup-skip]')!);
    fireEvent.change(typed(), { target: { value: PHRASE } });
    fireEvent.click(go());
    // No await before it: the click itself started the fresh sign-in.
    expect(freshAuthMock).toHaveBeenCalledTimes(1);
    expect(freshAuthMock.mock.calls[0]?.[0]).toEqual(preview().fresh_auth);
    expect(posts(sent)).toEqual([]);
    await waitFor(() => expect(posts(sent).length).toBe(1));
    expect(posts(sent)[0]).toMatchObject({
      path: `/api/instances/${FAMILY}/db-upgrade`,
      body: { plan_hash: 'plan-7a1c', typed: PHRASE, backup: 'database', skip_data_check: true, ...PROOF },
    });
    // The progress sheet opens on the new op; the panel closes.
    await waitFor(() => expect(sent.some((s) => s.path === `/api/instances/${FAMILY}/op` && s.query.includes('u1'))).toBe(true));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('cancelled sign-in keeps the phrase and says nothing changed', async () => {
    const sent = serve();
    freshAuthMock.mockRejectedValue(new FreshAuthError('cancelled', ''));
    await renderPanel();
    fireEvent.change(typed(), { target: { value: PHRASE } });
    fireEvent.click(go());
    await waitFor(() =>
      expect(q('[data-dbup-result]')!.textContent).toBe('The sign-in was cancelled: nothing changed.')
    );
    expect(q('[data-dbup-result] [role="alert"]')).toBeTruthy();
    expect(typed().value).toBe(PHRASE);
    expect(go().disabled).toBe(false);
    expect(posts(sent)).toEqual([]);

    freshAuthMock.mockRejectedValue(new FreshAuthError('blocked', 'Allow pop-ups'));
    fireEvent.click(go());
    await waitFor(() =>
      expect(q('[data-dbup-result]')!.textContent).toBe(
        'Your browser blocked the sign-in window. Allow pop-ups for this page, then click again.'
      )
    );
    expect(typed().value).toBe(PHRASE);
    expect(posts(sent)).toEqual([]);
  });

  it('Cancel stops a sign-in in progress and keeps the panel; idle, it closes', async () => {
    serve();
    freshAuthMock.mockReturnValue(new Promise(() => {}));
    const { onClose } = await renderPanel();
    fireEvent.change(typed(), { target: { value: PHRASE } });
    fireEvent.click(go());
    expect(go().disabled).toBe(true);
    await userEvent.click(q('[data-dbup-cancel]')!);
    expect(cancelMock).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    // (the mocked cancel doesn't end the flow:) the panel going away stops it too.
    cleanup();
    expect(cancelMock).toHaveBeenCalledTimes(2);
    cancelMock.mockReset();

    serve();
    const r = await renderPanel();
    await userEvent.click(q('[data-dbup-cancel]')!);
    expect(cancelMock).toHaveBeenCalledTimes(1);
    expect(r.onClose).toHaveBeenCalledTimes(1);
  });

  it('Cancel is disabled while the start is posted, so its refusal is not lost', async () => {
    let answer!: (r: Response) => void;
    const posted = new Promise<Response>((resolve) => (answer = resolve));
    servePage({
      routes: {
        [`GET /api/instances/${FAMILY}/db-upgrade`]: () => json(preview()),
        [`POST /api/instances/${FAMILY}/db-upgrade`]: () => posted,
      },
    });
    const { onClose } = await renderPanel();
    const cancel = () => q<HTMLButtonElement>('[data-dbup-cancel]')!;
    fireEvent.change(typed(), { target: { value: PHRASE } });
    expect(cancel().disabled).toBe(false);
    fireEvent.click(go());
    // The proof is in: the POST is on its way.
    await waitFor(() => expect(cancel().disabled).toBe(true));
    fireEvent.click(cancel());
    expect(onClose).not.toHaveBeenCalled();
    answer(json({ error: 'the plan changed: review it again' }, 409));
    await waitFor(() => expect(q('[data-dbup-result]')!.textContent).toContain('the plan changed'));
    expect(cancel().disabled).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('refusals show and Upgrade now stays disabled', async () => {
    const sent = serve(preview({ refusals: ['nextcloud-family is being backed up'] }));
    await renderPanel();
    const ref = q('[data-dbup-refusals]')!;
    expect(ref.getAttribute('role')).toBe('alert');
    expect(ref.textContent).toContain('nextcloud-family is being backed up');
    fireEvent.change(typed(), { target: { value: PHRASE } });
    expect(go().disabled).toBe(true);
    fireEvent.click(go());
    expect(freshAuthMock).not.toHaveBeenCalled();
    expect(posts(sent)).toEqual([]);
    cleanup();

    // A refused start (the plan changed) stays in the panel, phrase kept.
    const sent2 = serve(preview(), () => json({ error: 'the plan changed: review it again' }, 409));
    await renderPanel();
    fireEvent.change(typed(), { target: { value: PHRASE } });
    fireEvent.click(go());
    await waitFor(() => expect(q('[data-dbup-result]')!.textContent).toContain('the plan changed'));
    expect(posts(sent2).length).toBe(1);
    expect(typed().value).toBe(PHRASE);
  });
});
