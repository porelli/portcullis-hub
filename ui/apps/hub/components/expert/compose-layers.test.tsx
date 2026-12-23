import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { ComposeView } from '@portcullis/api';
import { ComposeLayers } from './compose-layers';
import { AXE_RULES, recordFor, stubWide, type Sent } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { FAMILY } from '../../test/fixtures/instance';
import { familyCompose } from '../../test/fixtures/expert';
import { IMPERSONATING, json, makeSession, type Route } from '../../../../packages/ui/test/session-fixture';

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

const COMPOSE = `/api/templates/compose/${FAMILY}`;
const RESTART = `/api/templates/restart/${FAMILY}`;
const q = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel);
const find = <T extends HTMLElement = HTMLElement>(sel: string) =>
  waitFor(() => {
    const el = q<T>(sel);
    if (!el) throw new Error('no ' + sel);
    return el;
  });
const writes = (sent: Sent[]) => sent.filter((s) => s.method !== 'GET');

function serve(o: { compose?: ComposeView; routes?: Record<string, Route>; session?: ReturnType<typeof makeSession> } = {}) {
  return servePage({
    session: o.session,
    routes: {
      [`GET ${COMPOSE}`]: () => json(o.compose ?? familyCompose),
      [`GET /api/instances/${FAMILY}/op`]: () => json(recordFor(FAMILY, 'op-restart', 'restart')),
      ...o.routes,
    },
  });
}

const show = (extra?: React.ReactNode) =>
  renderPage(
    <div>
      <ComposeLayers id={FAMILY} name="Nextcloud · Family" />
      {extra}
    </div>
  );

describe('<ComposeLayers>', () => {
  it('compose layers fold, override saves, restart asks then opens the sheet', async () => {
    const sent = serve({
      routes: {
        [`PUT ${COMPOSE}`]: () => json({ restart_required: true, status: 'saved' }),
        [`POST ${RESTART}`]: () => json({ op_id: 'op-restart', op: 'restart', instance: FAMILY, poll: '' }, 202),
      },
    });
    const { container } = show();
    const area = await find<HTMLTextAreaElement>('[data-x-override]');
    expect(area.value).toBe(familyCompose.user_override);
    expect(area).toHaveAccessibleName('Custom override');

    const cmd = q('[data-x-files]')!;
    expect(cmd.tagName).toBe('CODE');
    expect(cmd).toHaveTextContent(
      'docker compose -f templates/nextcloud/compose.yml -f instances/nextcloud-family/hub-override.yml -f instances/nextcloud-family/custom-override.yml'
    );

    const layers = [...container.querySelectorAll<HTMLDetailsElement>('details[data-x-layer]')];
    expect(layers.map((d) => d.getAttribute('data-x-layer'))).toEqual(['compose', 'hub', 'custom']);
    expect(layers.map((d) => d.open)).toEqual([false, false, true]);
    expect(q('summary', layers[0]!)).toHaveTextContent('1. compose.yml');
    expect(q('summary', layers[0]!)).toHaveTextContent('template — read-only (from the template source; updated by Sync)');
    expect(q('pre', layers[0]!)!.textContent).toBe(familyCompose.compose);
    expect(q('summary', layers[1]!)).toHaveTextContent('2. Hub override');
    expect(q('summary', layers[1]!)).toHaveTextContent('generated from Settings — read-only, regenerated before every start');
    expect(q('pre', layers[1]!)!.textContent).toBe(familyCompose.hub_override);
    expect(q('summary', layers[2]!)).toHaveTextContent('3. Custom override');
    expect(q('summary', layers[2]!)).toHaveTextContent('yours — applied last, kept across template updates; restart to apply');
    expect(layers[2]).toHaveTextContent('What a custom override may contain');
    for (const r of familyCompose.rules) expect(layers[2]).toHaveTextContent(r);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Save override: PUT {user_override}, then "Saved — restart to apply".
    await userEvent.clear(area);
    await userEvent.type(area, 'services: {{}');
    const saveBtn = screen.getByRole('button', { name: 'Save override' });
    expect(saveBtn).toHaveAttribute('data-x-save-override');
    await userEvent.click(saveBtn);
    await waitFor(() => expect(writes(sent)).toHaveLength(1));
    expect(writes(sent)[0]).toMatchObject({ method: 'PUT', path: COMPOSE, body: { user_override: 'services: {}' } });
    await waitFor(() => expect(q('[data-x-override-msg]')).toHaveTextContent('Saved — restart to apply'));
    expect(q('[data-x-save-override]')).toBeTruthy();

    // Restart app…: asks first (Cancel focused), Cancel sends nothing.
    const restart = screen.getByRole('button', { name: 'Restart app…' });
    expect(restart).toHaveAttribute('data-x-restart');
    await userEvent.click(restart);
    let dlg = await screen.findByRole('dialog');
    expect(dlg).toHaveTextContent('Restart nextcloud-family?');
    expect(dlg).toHaveTextContent('Restart nextcloud-family (every container stops, the selected ones start again)?');
    await waitFor(() => expect(within(dlg).getByRole('button', { name: 'Cancel' })).toHaveFocus());
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent)).toHaveLength(1);

    // Approve: POST (no body), then the progress sheet on its op.
    await userEvent.click(restart);
    dlg = await screen.findByRole('dialog');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Restart' }));
    await waitFor(() => expect(writes(sent)).toHaveLength(2));
    expect(writes(sent)[1]).toMatchObject({ method: 'POST', path: RESTART });
    await waitFor(() =>
      expect(sent.some((s) => s.method === 'GET' && s.path === `/api/instances/${FAMILY}/op` && s.query.includes('op_id=op-restart'))).toBe(true)
    );
  });

  it('a refused save shows at the override; removed and disabled words', async () => {
    let n = 0;
    serve({
      compose: { ...familyCompose, enabled: false, hub_override: '', hub_override_error: 'option quota: bad value' },
      routes: {
        [`PUT ${COMPOSE}`]: () =>
          n++ === 0
            ? json({ error: 'custom override: services.app: ports are not allowed' }, 400)
            : json({ restart_required: false, status: 'removed' }),
      },
    });
    const { container } = show();
    await find('[data-x-override]');
    // A disabled app: no restart.
    expect(screen.queryByRole('button', { name: 'Restart app…' })).toBeNull();
    const hub = q('details[data-x-layer="hub"]')!;
    expect(hub).toHaveTextContent('Cannot render: option quota: bad value');
    expect(q('pre', hub)!.textContent).toBe('# (nothing: no Settings need an override)');

    await userEvent.click(screen.getByRole('button', { name: 'Save override' }));
    const msg = await find('[data-x-override-msg][role="alert"]');
    expect(msg).toHaveTextContent('Not saved: custom override: services.app: ports are not allowed');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    await userEvent.clear(q<HTMLTextAreaElement>('[data-x-override]')!);
    await userEvent.click(screen.getByRole('button', { name: 'Save override' }));
    await waitFor(() => expect(q('[data-x-override-msg]')).toHaveTextContent('Removed — applies when the app is enabled'));
    expect(q('[data-x-override-msg]')).not.toHaveAttribute('role', 'alert');
  });

  it('an edited override makes leaving ask', async () => {
    serve();
    show(<a href="/apps/">All apps</a>);
    const stop = (e: MouseEvent) => e.preventDefault(); // jsdom can't navigate
    window.addEventListener('click', stop);
    try {
      const area = await find<HTMLTextAreaElement>('[data-x-override]');
      await userEvent.click(screen.getByRole('link', { name: 'All apps' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      await userEvent.type(area, '#');
      await userEvent.click(screen.getByRole('link', { name: 'All apps' }));
      expect(await screen.findByRole('dialog')).toHaveTextContent('Leave Nextcloud · Family?');
    } finally {
      window.removeEventListener('click', stop);
    }
  });

  it('while impersonating, Save override and Restart app… are off; the layers still read', async () => {
    serve({ session: makeSession({ impersonation: IMPERSONATING }) });
    show();
    const area = await find<HTMLTextAreaElement>('[data-x-override]');
    expect(area).toHaveAttribute('readonly');
    expect(screen.getByRole('button', { name: 'Save override' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Restart app…' })).toBeDisabled();
    expect(q('details[data-x-layer="compose"] pre')!.textContent).toBe(familyCompose.compose);
  });
});
