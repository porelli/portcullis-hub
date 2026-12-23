import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { InstanceView } from '@portcullis/api';
import { InstanceNotices } from './instance-notices';
import { InstanceHeader } from './instance-header';
import { opClock } from '../../lib/updates/format';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import {
  FAMILY,
  HA_ERROR,
  HA_REASONS,
  familyInstance,
  haEnableFailed,
  haInstance,
  pageDoctor,
  restartRunning,
} from '../../test/fixtures/instance';
import { json } from '../../../../packages/ui/test/session-fixture';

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
// next/link drops the trailing slash outside the export (trailingSlash is the build's).
const href = (el: Element) => el.getAttribute('href')!.replace(/\/(\?|$)/, '$1');

describe('<InstanceNotices>', () => {
  it('op banner with Show progress opens the sheet', async () => {
    const running = restartRunning(new Date());
    const sent = servePage({
      routes: { [`GET /api/instances/${FAMILY}/op`]: () => json(running) },
    });
    const { container } = renderPage(<InstanceNotices inst={familyInstance} op={running} compat={undefined} />);
    const banner = await find('#op-banner-' + FAMILY);
    // "Restarting · step 1 of 3 · 12 s" (the old elapsed words: 12s).
    expect(banner.textContent).toMatch(/^Restarting · step 1 of 3 · 1\ds/);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(within(banner).getByRole('button', { name: 'Show progress' }));
    await waitFor(() =>
      expect(sent.some((s) => s.path === `/api/instances/${FAMILY}/op` && s.query.includes('op_id=' + running.op_id))).toBe(true)
    );
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('doctor line links to /doctor/?instance=', async () => {
    servePage({ doctor: pageDoctor });
    const { container } = renderPage(<InstanceNotices inst={familyInstance} op={null} compat={undefined} />);
    const line = await find('#doctor-line-' + FAMILY);
    // The muted finding and gitea's are not counted.
    expect(line).toHaveTextContent('Doctor: 1 finding for this instance — the office container keeps restarting.');
    expect(href(within(line).getByRole('link', { name: 'Open in Doctor' }))).toBe('/doctor?instance=' + FAMILY);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // Nothing when the doctor found nothing for it.
    servePage({ doctor: pageDoctor });
    renderPage(<InstanceNotices inst={{ ...familyInstance, id: 'immich' }} op={null} compat={undefined} />);
    await find('[data-inst-notices]');
    await new Promise((r) => setTimeout(r, 20));
    expect(q('[id^="doctor-line-"]')).toBeNull();
  });

  it('notices for failed, deleting, restoring and refused compat', async () => {
    servePage();
    const del = { open: vi.fn() };
    const { container } = renderPage(
      <>
        <InstanceHeader inst={haInstance} />
        <InstanceNotices inst={haInstance} op={haEnableFailed} compat={haInstance.compat} />
      </>,
      { del }
    );

    // The failed last op, with Details (the Logs tab) and show steps.
    const banner = await find('#op-banner-homeassistant');
    expect(banner).toHaveTextContent(
      `Last enable failed (${opClock(haEnableFailed.at)}): port 8123 is already in use. Details · show steps`
    );
    expect(href(within(banner).getByRole('link', { name: 'Details' }))).toBe('/apps/instance?id=homeassistant&tab=logs');
    expect(within(banner).getByRole('button', { name: 'show steps' })).toHaveAttribute('data-op-show', 'homeassistant');

    // The error state.
    expect(q('[data-inst-notice="error"]')).toHaveTextContent("can't run: " + HA_ERROR);

    // The refused verdict: its reasons on the page, and Enable disabled.
    const compat = q('[data-compat-reasons]')!;
    expect(within(compat).getByRole('heading', { name: "Rootless Podman can't run here" })).toBeTruthy();
    expect(within(compat).getAllByRole('listitem').map((li) => li.textContent)).toEqual(HA_REASONS);
    expect(compat).toHaveTextContent("It can't be started here until the reasons above are resolved.");
    const enable = await screen.findByRole('button', { name: 'Enable' });
    expect(enable).toBeDisabled();
    expect((await axe(container, { rules: { ...AXE_RULES.rules, 'heading-order': { enabled: false } } })).violations).toEqual([]);
    cleanup();

    // A delete that stopped part-way: open Delete opens the delete dialog.
    servePage();
    const deleting: InstanceView = { ...familyInstance, state: 'deleting' };
    renderPage(<InstanceNotices inst={deleting} op={null} compat={undefined} />, { del });
    const d = await find('[data-inst-notice="deleting"]');
    expect(d).toHaveTextContent('A delete stopped part-way: open Delete to finish it (the first backup is kept).');
    const go = within(d).getByRole('button', { name: 'open Delete' });
    expect(go).toHaveAttribute('data-page-tab-go', 'delete');
    await userEvent.click(go);
    expect(del.open).toHaveBeenCalledWith(FAMILY);
    cleanup();

    // A restore that didn't finish: the Backups tab.
    servePage();
    const restoring: InstanceView = { ...familyInstance, state: 'restoring' };
    renderPage(<InstanceNotices inst={restoring} op={null} compat={undefined} />);
    const r = await find('[data-inst-notice="restoring"]');
    expect(r).toHaveTextContent(
      "A restore didn't finish: restore it again from Backups (its pre-restore backup is put back first)."
    );
    const backups = within(r).getByRole('link', { name: 'Backups' });
    expect(backups).toHaveAttribute('data-page-tab-go', 'backups');
    expect(href(backups)).toBe(`/apps/instance?id=${FAMILY}&tab=backups`);
  });

  it('a stopped or successful last op and an ok verdict say nothing', async () => {
    servePage();
    const stopped = { ...haEnableFailed, stopped_at: '2026-12-22T07:42:00Z', error: '' };
    renderPage(
      <InstanceNotices
        inst={familyInstance}
        op={stopped}
        compat={{ runtime: 'podman', status: 'ok', reasons: [] }}
      />
    );
    await find('[data-inst-notices]');
    expect(q('#op-banner-' + FAMILY)).toBeNull();
    expect(q('[data-compat-reasons]')).toBeNull();
    cleanup();

    servePage();
    renderPage(<InstanceNotices inst={familyInstance} op={{ ...haEnableFailed, ok: true, error: '' }} compat={undefined} />);
    await find('[data-inst-notices]');
    expect(q('#op-banner-' + FAMILY)).toBeNull();
  });

  it('a degraded verdict lists its reasons without the refusal line', async () => {
    servePage();
    renderPage(
      <InstanceNotices
        inst={familyInstance}
        op={null}
        compat={{ runtime: 'kubernetes', status: 'degraded', reasons: ['No GPU here.'] }}
      />
    );
    const c = await find('[data-compat-reasons]');
    expect(within(c).getByRole('heading', { name: 'Kubernetes works, with limits' })).toBeTruthy();
    expect(c).toHaveTextContent('No GPU here.');
    expect(c).not.toHaveTextContent("It can't be started here");
  });
});
