import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { EnvView } from '@portcullis/api';
import { EnvTable } from './env-table';
import { ENV_NAME_MSG } from '../../lib/expert/env';
import { AXE_RULES, linkHref, stubWide, type Sent } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { FAMILY } from '../../test/fixtures/instance';
import { familyEnv } from '../../test/fixtures/expert';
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

const ENV = `/api/instances/${FAMILY}/env`;
const q = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel);
const rowOf = (name: string) =>
  waitFor(() => {
    const el = q(`[data-env-row="${name}"]`);
    if (!el) throw new Error('no row ' + name);
    return el;
  });
const writes = (sent: Sent[]) => sent.filter((s) => s.method !== 'GET');

function serve(o: { env?: EnvView; routes?: Record<string, Route>; session?: ReturnType<typeof makeSession> } = {}) {
  return servePage({
    session: o.session,
    routes: {
      [`GET ${ENV}`]: () => json(o.env ?? familyEnv),
      ...o.routes,
    },
  });
}

const show = (extra?: React.ReactNode) =>
  renderPage(
    <div>
      <EnvTable id={FAMILY} name="Nextcloud · Family" />
      {extra}
    </div>
  );

describe('<EnvTable>', () => {
  it('env rows: sources, states and locks with links', async () => {
    serve();
    const { container } = show();
    const box = await waitFor(() => {
      const el = q('[data-env-box]');
      if (!el || !q('[data-env-row]', el)) throw new Error('no box');
      return el;
    });
    const card = box.closest('section')!;
    expect(within(card).getByRole('heading', { name: 'Environment variables' })).toBeTruthy();
    expect(card).toHaveTextContent('Your values are written after every template, Hub and Settings value; an enabled app restarts.');
    const heads = [...box.querySelectorAll('thead th')].map((th) => th.textContent);
    expect(heads).toEqual(['Variable', 'Default (template / Hub)', 'Your value', 'Actions']);

    const php = await rowOf('PHP_MEMORY_LIMIT');
    expect(php.tagName).toBe('TR');
    expect(q('code', php)).toHaveTextContent('PHP_MEMORY_LIMIT');
    expect(php).toHaveTextContent('512M');
    expect(php).toHaveTextContent('template');
    expect(q<HTMLInputElement>('[data-env-input]', php)!.value).toBe('1G');
    expect(q<HTMLInputElement>('[data-env-input]', php)!.style.minHeight).toBe('var(--pc-touch)');
    expect(php).toHaveTextContent('overridden');
    expect(within(php).getByRole('button', { name: 'Save' })).toHaveAttribute('data-env-set');
    expect(within(php).getByRole('button', { name: 'Reset to default' })).toHaveAttribute('data-env-reset');

    const hub = await rowOf('NEXTCLOUD_TRUSTED_DOMAINS');
    expect(hub).toHaveTextContent('set by the Hub');
    expect(hub).toHaveTextContent("set by the Hub — can't be overridden");
    expect(q('[data-env-lock] svg', hub)).toBeTruthy();
    expect(within(hub).queryAllByRole('button')).toEqual([]);

    const smtp = await rowOf('SMTP_HOST');
    expect(smtp).toHaveTextContent('Settings');
    expect(smtp).toHaveTextContent('set by a setting — change it under Settings');
    const link = within(smtp).getByRole('link', { name: 'change it under Settings' });
    expect(linkHref(link)).toBe(`/apps/instance/?id=${FAMILY}&tab=settings`);

    const pg = await rowOf('POSTGRES_PASSWORD');
    expect(pg).toHaveTextContent('set (hidden)');
    expect(pg).toHaveTextContent('secret');
    expect(q('input', pg)).toBeNull();
    expect(container.innerHTML).not.toContain('[set]');

    const proto = await rowOf('OVERWRITEPROTOCOL');
    expect(q('[data-env-cell]', proto)).toHaveTextContent('default');
    expect(within(proto).getByRole('button', { name: 'Override…' })).toHaveAttribute('data-env-override');

    const mine = await rowOf('MY_DEBUG_FLAG');
    expect(mine).toHaveTextContent('—');
    expect(mine).toHaveTextContent('yours');
    expect(mine).toHaveTextContent('added');
    expect(within(mine).getByRole('button', { name: 'Remove' })).toHaveAttribute('data-env-reset');

    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('Override… then Save PUTs the value; Reset DELETEs', async () => {
    const sent = serve({
      routes: {
        [`PUT ${ENV}/OVERWRITEPROTOCOL`]: () => json({ row: null, effect: 'restart' }),
        [`DELETE ${ENV}/PHP_MEMORY_LIMIT`]: () => json({ row: null, effect: 'none' }),
        [`DELETE ${ENV}/MY_DEBUG_FLAG`]: () => json({ row: null, effect: 'restart' }),
      },
    });
    const { container } = show();
    const proto = await rowOf('OVERWRITEPROTOCOL');
    await userEvent.click(within(proto).getByRole('button', { name: 'Override…' }));
    const input = q<HTMLInputElement>('[data-env-input]', proto)!;
    expect(input.value).toBe('');
    await waitFor(() => expect(input).toHaveFocus());
    // Cancel closes it again, nothing sent.
    const cancel = within(proto).getByRole('button', { name: 'Cancel' });
    expect(cancel).toHaveAttribute('data-env-cancel');
    await userEvent.click(cancel);
    expect(q('[data-env-input]', proto)).toBeNull();
    expect(q('[data-env-cell]', proto)).toHaveTextContent('default');

    await userEvent.click(within(proto).getByRole('button', { name: 'Override…' }));
    expect(q('[data-env-cancel]', proto)).toBeTruthy();
    await userEvent.type(q<HTMLInputElement>('[data-env-input]', proto)!, 'http');
    await userEvent.click(within(proto).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(writes(sent)).toHaveLength(1));
    expect(writes(sent)[0]).toMatchObject({ method: 'PUT', path: `${ENV}/OVERWRITEPROTOCOL`, body: { value: 'http' } });
    const msg = await waitFor(() => {
      const el = q('[data-env-msg]')!;
      if (!el.textContent) throw new Error('no msg');
      return el;
    });
    expect(msg).toHaveTextContent('OVERWRITEPROTOCOL saved — the app restarts.');
    // The rows are read again after the change.
    await waitFor(() => expect(sent.filter((s) => s.method === 'GET' && s.path === ENV).length).toBe(2));

    await userEvent.click(within(await rowOf('PHP_MEMORY_LIMIT')).getByRole('button', { name: 'Reset to default' }));
    await waitFor(() => expect(writes(sent)).toHaveLength(2));
    expect(writes(sent)[1]).toMatchObject({ method: 'DELETE', path: `${ENV}/PHP_MEMORY_LIMIT` });
    await waitFor(() => expect(q('[data-env-msg]')).toHaveTextContent('PHP_MEMORY_LIMIT reset — applies at the next start.'));

    await userEvent.click(within(await rowOf('MY_DEBUG_FLAG')).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(writes(sent)).toHaveLength(3));
    expect(writes(sent)[2]).toMatchObject({ method: 'DELETE', path: `${ENV}/MY_DEBUG_FLAG` });
    await waitFor(() => expect(q('[data-env-msg]')).toHaveTextContent('MY_DEBUG_FLAG removed — the app restarts.'));
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('add form refuses bad names inline and sends nothing', async () => {
    const sent = serve({ routes: { [`PUT ${ENV}/http_proxy`]: () => json({ row: null, effect: 'restart' }) } });
    const { container } = show();
    await rowOf('PHP_MEMORY_LIMIT');
    expect(q('[data-env-add-form]')).toBeNull();
    const open = screen.getByRole('button', { name: 'Add your own variable' });
    expect(open).toHaveAttribute('data-env-add-open');
    await userEvent.click(open);
    const form = q('[data-env-add-form]')!;
    expect(within(form).getByRole('button', { name: 'Add' })).toHaveAttribute('data-env-add');
    expect(within(form).getByRole('button', { name: 'Cancel' })).toHaveAttribute('data-env-add-cancel');
    const name = q<HTMLInputElement>('[data-env-new-name]', form)!;
    const value = q<HTMLInputElement>('[data-env-new-value]', form)!;
    expect(name).toHaveAttribute('placeholder', 'MY_VARIABLE');
    expect(value).toHaveAttribute('placeholder', 'value');
    // 44 px touch targets.
    expect(name.style.minHeight).toBe('var(--pc-touch)');
    expect(value.style.minHeight).toBe('var(--pc-touch)');
    await waitFor(() => expect(name).toHaveFocus());
    await userEvent.type(value, 'v');

    const rule = ": names are A–Z, a–z, 0–9 and “_” (up to 128), and can't start with PORTCULLIS_.";
    for (const bad of ['', '1X', 'A-B', 'A'.repeat(129), 'PORTCULLIS_X']) {
      await userEvent.clear(name);
      if (bad) {
        await userEvent.click(name);
        await userEvent.paste(bad);
      }
      await userEvent.click(within(form).getByRole('button', { name: 'Add' }));
      const alert = within(form).getByRole('alert');
      expect(alert.textContent).toBe(bad ? bad + rule : ENV_NAME_MSG);
      expect(name).toHaveAttribute('aria-invalid', 'true');
    }
    expect(ENV_NAME_MSG).toBe('MY_VARIABLE' + rule);
    expect(writes(sent)).toEqual([]);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // A lower-case name is the server's too (http_proxy): accepted and sent.
    await userEvent.clear(name);
    await userEvent.type(name, 'http_proxy');
    expect(within(form).queryByRole('alert')).toBeNull();
    await userEvent.click(within(form).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(writes(sent)).toHaveLength(1));
    expect(writes(sent)[0]).toMatchObject({ method: 'PUT', path: `${ENV}/http_proxy`, body: { value: 'v' } });
    await waitFor(() => expect(q('[data-env-add-form]')).toBeNull());
    expect(q('[data-env-msg]')).toHaveTextContent('http_proxy saved — the app restarts.');

    // Cancel closes the form and drops what was typed.
    await userEvent.click(screen.getByRole('button', { name: 'Add your own variable' }));
    await userEvent.type(q<HTMLInputElement>('[data-env-new-name]')!, 'X');
    await userEvent.click(within(q('[data-env-add-form]')!).getByRole('button', { name: 'Cancel' }));
    expect(q('[data-env-add-form]')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Add your own variable' }));
    expect(q<HTMLInputElement>('[data-env-new-name]')!.value).toBe('');
  });

  it('a server refusal shows at the row', async () => {
    const sent = serve({
      routes: {
        [`PUT ${ENV}/OVERWRITEPROTOCOL`]: () =>
          json({ error: 'OVERWRITEPROTOCOL is used outside environment: in the template\'s compose file; change it through Settings or the custom compose override' }, 400),
        [`DELETE ${ENV}/PHP_MEMORY_LIMIT`]: () => json({ error: 'an operation on nextcloud-family is in progress' }, 409),
        [`PUT ${ENV}/MY_THING`]: () => json({ error: 'MY_THING: secrets aren\'t overridden here: use Settings' }, 400),
      },
    });
    const { container } = show();
    const proto = await rowOf('OVERWRITEPROTOCOL');
    await userEvent.click(within(proto).getByRole('button', { name: 'Override…' }));
    await userEvent.type(q<HTMLInputElement>('[data-env-input]', proto)!, 'http');
    await userEvent.click(within(proto).getByRole('button', { name: 'Save' }));
    const alert = await within(proto).findByRole('alert');
    expect(alert).toHaveTextContent(
      "Override of OVERWRITEPROTOCOL failed: OVERWRITEPROTOCOL is used outside environment: in the template's compose file; change it through Settings or the custom compose override"
    );
    // The typed value stays for another try; the message line is no success.
    expect(q<HTMLInputElement>('[data-env-input]', proto)!.value).toBe('http');
    expect(q('[data-env-msg]')!.textContent).toBe('');

    const php = await rowOf('PHP_MEMORY_LIMIT');
    await userEvent.click(within(php).getByRole('button', { name: 'Reset to default' }));
    expect(await within(php).findByRole('alert')).toHaveTextContent(
      'Reset of PHP_MEMORY_LIMIT: the app is restarting — try again in a moment'
    );

    await userEvent.click(screen.getByRole('button', { name: 'Add your own variable' }));
    const form = q('[data-env-add-form]')!;
    await userEvent.type(q<HTMLInputElement>('[data-env-new-name]', form)!, 'MY_THING');
    await userEvent.click(within(form).getByRole('button', { name: 'Add' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent(
      "Override of MY_THING failed: MY_THING: secrets aren't overridden here: use Settings"
    );
    expect(writes(sent)).toHaveLength(3);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('phone: rows stack', async () => {
    stubWide(false);
    serve();
    const { container } = show();
    const php = await rowOf('PHP_MEMORY_LIMIT');
    expect(q('table')).toBeNull();
    expect(php.tagName).not.toBe('TR');
    expect(php).toHaveTextContent('default 512M');
    const bt = q('[data-env-buttons]', php)!;
    const save = within(bt).getByRole('button', { name: 'Save' });
    const reset = within(bt).getByRole('button', { name: 'Reset to default' });
    expect(save).toHaveClass('flex-1');
    expect(reset).toHaveClass('flex-1');
    expect(q<HTMLInputElement>('[data-env-input]', php)!.value).toBe('1G');
    expect(q<HTMLInputElement>('[data-env-input]', php)!.style.minHeight).toBe('var(--pc-touch)');
    expect(await rowOf('POSTGRES_PASSWORD')).toHaveTextContent('default set (hidden)');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('an open override or add form makes leaving ask', async () => {
    serve();
    show(<a href="/apps/">All apps</a>);
    const stop = (e: MouseEvent) => e.preventDefault(); // jsdom can't navigate
    window.addEventListener('click', stop);
    try {
      // Clean: the link goes through.
      await rowOf('OVERWRITEPROTOCOL');
      await userEvent.click(screen.getByRole('link', { name: 'All apps' }));
      expect(screen.queryByRole('dialog')).toBeNull();

      // An open Override… with nothing typed loses nothing: no ask.
      const proto = await rowOf('OVERWRITEPROTOCOL');
      await userEvent.click(within(proto).getByRole('button', { name: 'Override…' }));
      await userEvent.click(screen.getByRole('link', { name: 'All apps' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      // Something typed: leaving asks.
      await userEvent.type(q<HTMLInputElement>('[data-env-input]', proto)!, 'h');
      await userEvent.click(screen.getByRole('link', { name: 'All apps' }));
      const dlg = await screen.findByRole('dialog');
      expect(dlg).toHaveTextContent('Leave Nextcloud · Family?');
      await userEvent.click(within(dlg).getByRole('button', { name: 'Stay' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await userEvent.click(within(await rowOf('OVERWRITEPROTOCOL')).getByRole('button', { name: 'Cancel' }));

      await userEvent.click(screen.getByRole('button', { name: 'Add your own variable' }));
      await userEvent.type(q<HTMLInputElement>('[data-env-new-name]')!, 'X');
      await userEvent.click(screen.getByRole('link', { name: 'All apps' }));
      expect(await screen.findByRole('dialog')).toHaveTextContent('Leave Nextcloud · Family?');
    } finally {
      window.removeEventListener('click', stop);
    }
  });

  it('while impersonating, every write is off with the reason; the rows still read', async () => {
    serve({ session: makeSession({ impersonation: IMPERSONATING }) });
    show();
    const php = await rowOf('PHP_MEMORY_LIMIT');
    expect(within(php).getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(within(php).getByRole('button', { name: 'Reset to default' })).toBeDisabled();
    expect(php).toHaveTextContent('Read-only while impersonating');
    expect(within(await rowOf('OVERWRITEPROTOCOL')).getByRole('button', { name: 'Override…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add your own variable' })).toBeDisabled();
    expect(q<HTMLInputElement>('[data-env-input]', php)).toBeDisabled();
  });
});
