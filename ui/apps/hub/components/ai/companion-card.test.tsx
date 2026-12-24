import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { InstanceAIView, InstanceView } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AITab } from './ai-tab';
import { aiView, companion, line, running, stopped } from './test-fixtures';
import { AXE_RULES, stubWide, type Sent } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { FAMILY } from '../../test/fixtures/instance';
import { IMPERSONATING, json, makeSession, type Route } from '../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

const AI = `GET /api/instances/${FAMILY}/ai`;
const PUT = `PUT /api/instances/${FAMILY}/ai`;
const REVOKE = `POST /api/instances/${FAMILY}/ai/revoke`;
const DISMISS = `POST /api/instances/${FAMILY}/ai/dismiss`;
const ACTIVITY = 'GET /api/ai/activity';

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const card = () =>
  waitFor(() => {
    const el = q('[data-ai-companion="nextcloud-mcp"]');
    if (!el) throw new Error('no card');
    return el;
  });
const writes = (sent: Sent[]) => sent.filter((s) => s.method !== 'GET');

function serve(view: InstanceAIView | (() => InstanceAIView), routes: Record<string, Route> = {}, session = makeSession()) {
  return servePage({
    session,
    routes: {
      [AI]: () => json(typeof view === 'function' ? view() : view),
      [ACTIVITY]: () => json({ lines: [line()], incomplete: false, older_not_loaded: false }),
      ...routes,
    },
  });
}

function show(inst: InstanceView = stopped) {
  return renderPage(<AITab inst={inst} />);
}

describe('<CompanionCard>', () => {
  it('companion facts and state', async () => {
    serve(aiView({ companions: [companion({ own_rules: true })] }));
    const { container } = show(running);
    const c = await card();
    expect(q('[data-ai-tab]')).toHaveAttribute('data-ai-tab', FAMILY);
    expect(within(c).getByRole('heading', { level: 2 })).toHaveTextContent('Nextcloud MCP nextcloud-mcp');
    // The state word and the source badge, each with its sentence on the page (not a title).
    expect(q('[data-ai-state]')).toHaveTextContent('on');
    expect(q('[data-ai-source]')).toHaveTextContent('official');
    expect(q('[data-ai-source]')!.nextElementSibling).toHaveTextContent("The app's or its upstream's own MCP server.");
    expect(c).toHaveTextContent('On: AI assistants of the people below can use it.');
    const facts = Array.from(c.querySelectorAll('dt')).map((dt) => dt.textContent + ': ' + dt.nextElementSibling!.textContent);
    expect(facts).toEqual([
      'MCP URL: https://family.example.org/mcp',
      'Server: a companion container · source ↗',
      'Identity: an app token per person, made by the Hub',
      "People: 4 (the app's settings population: who can use it with AI)",
      'Credentials: 3 active, 1 being revoked',
      'Asks to confirm: delete_file, share_file',
      'Never allowed: admin_users',
    ]);
    expect(within(c).getByRole('link', { name: 'source ↗' })).toHaveAttribute('href', 'https://github.com/example/nextcloud-mcp');
    expect(q('[data-ai-own-rules]')).toHaveTextContent(
      "Nextcloud MCP applies its own rules: people sign in to it with the app's own sign-in, and Portcullis doesn't log or confirm its AI actions."
    );
    // The drawn restart note while running.
    expect(q('[data-ai-restart-note]')).toHaveTextContent(
      'The app is running: switching AI support on or off, or changing its mode, restarts it (its router labels change).'
    );
    expect(q<HTMLInputElement>('[data-ai-sw]')!.checked).toBe(true);
    expect(q<HTMLSelectElement>('[data-ai-mode]')!.value).toBe('read_write');
    expect(Array.from(q<HTMLSelectElement>('[data-ai-mode]')!.options).map((o) => o.text)).toEqual([
      'Read and write, with confirmations',
      'Read only',
    ]);
    expect(c).toHaveTextContent(
      "Revoking ends the app-side AI credentials at once (the app's revoke hook); people's assistants get new ones on their next request while AI support is on."
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('identity headers: no credentials, no revoke; app_oauth: its own revoke note; no routers', async () => {
    serve(
      aiView({
        companions: [
          companion({ name: 'hdr', label: 'Hdr', identity_mode: 'identity_headers', modes: ['read_only'], mode: 'read_only', confirm: [], never: [] }),
          companion({ name: 'oa', label: 'OA', identity_mode: 'app_oauth', upstream: 'community', kind: 'builtin', url: '' }),
        ],
      })
    );
    show(running);
    const hdr = await waitFor(() => {
      const el = q('[data-ai-companion="hdr"]');
      if (!el) throw new Error('no card');
      return el;
    });
    expect(hdr).not.toHaveTextContent('Credentials');
    expect(hdr).not.toHaveTextContent('Asks to confirm');
    expect(hdr.querySelector('[data-ai-revoke]')).toBeNull();
    // One mode: shown as a word, no select (and none sent).
    expect(hdr.querySelector('[data-ai-mode]')).toBeNull();
    expect(hdr).toHaveTextContent('Read only');
    const oa = q('[data-ai-companion="oa"]')!;
    expect(oa.querySelector('[data-ai-source]')).toHaveTextContent('community');
    expect(oa).toHaveTextContent('A community MCP server, vetted for this template.');
    expect(oa).toHaveTextContent('Serverbuilt into the app · source ↗');
    expect(oa).not.toHaveTextContent('MCP URL');
    expect(oa).toHaveTextContent("Revoking ends their AI access through the app's own sign-in; they sign in again in the app.");
    // hdr goes through the gate: router labels change.
    expect(q('[data-ai-restart-note]')).toHaveTextContent('(its router labels change)');
  });

  it('switch and mode save asks while running, then PUT {companion, enabled, mode}', async () => {
    const sent = serve(aiView(), {
      [PUT]: () =>
        json({
          ...aiView({ companions: [companion({ enabled: false, mode: 'read_only', status: 'off' })] }),
          restarts: true,
          warnings: ['the app answered slowly'],
        }),
    });
    show(running);
    const c = await card();
    await userEvent.click(q('[data-ai-sw]')!);
    await userEvent.selectOptions(q<HTMLSelectElement>('[data-ai-mode]')!, 'read_only');

    // Cancel: nothing is sent.
    await userEvent.click(q('[data-ai-save]')!);
    let dialog = await screen.findByRole('dialog', { name: 'Save AI support for nextcloud-mcp?' });
    expect(dialog).toHaveTextContent('The app is running: saving AI support for nextcloud-mcp restarts it.');
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(cancel).toHaveFocus());
    await userEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent)).toEqual([]);

    await userEvent.click(q('[data-ai-save]')!);
    dialog = await screen.findByRole('dialog', { name: 'Save AI support for nextcloud-mcp?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(q('[data-ai-result]')).toHaveTextContent('Saved: the app restarted.'));
    expect(writes(sent)).toEqual([
      {
        method: 'PUT',
        path: `/api/instances/${FAMILY}/ai`,
        query: '',
        body: { companions: { 'nextcloud-mcp': { enabled: false, mode: 'read_only' } } },
      },
    ]);
    expect(c.querySelector('[data-ai-result]')).toHaveTextContent('the app answered slowly');
    // The answer is the tab now.
    expect(q('[data-ai-state]')).toHaveTextContent('off');
    expect(q<HTMLInputElement>('[data-ai-sw]')!.checked).toBe(false);
    expect(await screen.findByText('AI support for nextcloud-mcp saved.')).toBeInTheDocument();
  });

  it('a stopped app saves without asking; one mode sends only enabled; a refusal stays in the card', async () => {
    const sent = serve(aiView({ companions: [companion({ modes: ['read_only'], mode: 'read_only' })] }), {
      [PUT]: () => json({ error: 'nextcloud-family changed meanwhile' }, 409),
    });
    show(stopped);
    await card();
    expect(q('[data-ai-restart-note]')).toBeNull();
    await userEvent.click(q('[data-ai-save]')!);
    const alert = await waitFor(() => {
      const a = q('[data-ai-result] [role="alert"]');
      if (!a) throw new Error('no alert');
      return a;
    });
    expect(alert).toHaveTextContent('nextcloud-family changed meanwhile');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes(sent).map((s) => s.body)).toEqual([{ companions: { 'nextcloud-mcp': { enabled: true } } }]);
    expect(q<HTMLButtonElement>('[data-ai-save]')!.disabled).toBe(false);
  });

  it('a 202 opens the operation sheet', async () => {
    const sent = serve(aiView(), {
      [PUT]: () => json({ op_id: 'op-ai', op: 'ai', instance: FAMILY, poll: `/api/instances/${FAMILY}/op?op_id=op-ai` }, 202),
      [`GET /api/instances/${FAMILY}/op`]: () => json(null),
    });
    show(stopped);
    await card();
    await userEvent.click(q('[data-ai-sw]')!);
    await userEvent.click(q('[data-ai-save]')!);
    await waitFor(() => expect(sent.some((s) => s.path === `/api/instances/${FAMILY}/op` && s.query.includes('op_id=op-ai'))).toBe(true));
    expect(q('[data-ai-result]')).not.toHaveTextContent('Saved');
  });

  it('revoke one person vs everyone: dialog words and body', async () => {
    let release: () => void = () => {};
    let held = true;
    const sent = serve(aiView(), {
      [REVOKE]: () =>
        held
          ? new Promise<Response>((res) => {
              release = () => res(json({ status: 'revoked' }));
            })
          : json({ status: 'revoked' }),
    });
    show(stopped);
    const c = await card();
    const activityReads = () => sent.filter((s) => s.path === '/api/ai/activity').length;
    await waitFor(() => expect(activityReads()).toBe(1));

    // Empty: everyone (revoke_all), red.
    await userEvent.click(q('[data-ai-revoke]')!);
    let dialog = await screen.findByRole('dialog', { name: 'Revoke AI credentials now?' });
    expect(dialog).toHaveTextContent("Revoke everyone's AI credentials for nextcloud-mcp now (revoke_all)?");
    expect(within(dialog).getByRole('button', { name: 'Revoke' }).className).toMatch(/danger/);
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus());
    await userEvent.click(within(dialog).getByRole('button', { name: 'Revoke' }));
    // In flight: Revoke is disabled (no second POST).
    await waitFor(() => expect(q<HTMLButtonElement>('[data-ai-revoke]')!.disabled).toBe(true));
    held = false;
    release();
    await waitFor(() => expect(c.querySelector('[data-ai-result]')).toHaveTextContent('Revoked for everyone.'));
    expect(q<HTMLButtonElement>('[data-ai-revoke]')!.disabled).toBe(false);
    // The activity is read again.
    await waitFor(() => expect(activityReads()).toBe(2));

    // One person, chosen with the person picker.
    const pick = q<HTMLInputElement>('[data-ai-revoke-user]')!;
    expect(pick).toHaveAttribute('data-pick', 'person');
    expect(pick).toHaveAttribute('data-pick-population');
    expect(pick).toHaveAttribute('placeholder', 'username (empty: everyone)');
    await userEvent.type(pick, 'Le');
    const list = await screen.findByRole('listbox', { name: 'Revoke for' });
    await userEvent.click(within(list).getByRole('option', { name: /^lea/ }));
    expect(pick.value).toBe('lea');
    await userEvent.click(q('[data-ai-revoke]')!);
    dialog = await screen.findByRole('dialog', { name: 'Revoke AI credentials now?' });
    expect(dialog).toHaveTextContent("Revoke lea's AI credentials for nextcloud-mcp now?");
    await userEvent.click(within(dialog).getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(c.querySelector('[data-ai-result]')).toHaveTextContent('Revoked for lea.'));

    expect(writes(sent).map((s) => [s.path, s.body])).toEqual([
      [`/api/instances/${FAMILY}/ai/revoke`, { companion: 'nextcloud-mcp' }],
      [`/api/instances/${FAMILY}/ai/revoke`, { companion: 'nextcloud-mcp', user: 'lea' }],
    ]);
    expect(pick.value).toBe('');

    // Cancel sends nothing.
    await userEvent.click(q('[data-ai-revoke]')!);
    dialog = await screen.findByRole('dialog', { name: 'Revoke AI credentials now?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent)).toHaveLength(2);
  });

  it('dismiss dialog words and POST', async () => {
    let reads = 0;
    const sent = serve(
      () => {
        reads++;
        return aiView({ companions: [companion({ unmatched: reads === 1 ? ['giulia'] : [] })] });
      },
      { [DISMISS]: () => json({ status: 'dismissed', instance: FAMILY, user: 'giulia' }) }
    );
    show(stopped);
    await card();
    const box = q('[data-ai-unmatched]')!;
    expect(box).toHaveTextContent(
      'Left before their account could be matched — their other sessions and tokens in the app remain: deactivate or delete them in Nextcloud MCP (Settings > People), then dismiss.'
    );
    const btn = within(box).getByRole('button', { name: 'Dismiss…' });
    expect(btn).toHaveAttribute('data-ai-dismiss');
    // A trigger that opens a red confirm: outline with red text, as Revoke… and Unwire….
    expect(btn.className).toMatch(/text-danger-text/);
    expect(btn.className).not.toMatch(/bg-danger/);
    expect(btn).toHaveAttribute('data-user', 'giulia');
    expect(within(box).getByText('giulia').tagName).toBe('CODE');

    await userEvent.click(btn);
    let dialog = await screen.findByRole('dialog', { name: 'Dismiss giulia?' });
    expect(dialog).toHaveTextContent(
      'Only do this once their account was deactivated or deleted in the app: otherwise they keep their access to it.'
    );
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(cancel).toHaveFocus());
    await userEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent)).toEqual([]);

    await userEvent.click(btn);
    dialog = await screen.findByRole('dialog', { name: 'Dismiss giulia?' });
    const approve = within(dialog).getByRole('button', { name: 'Dismiss' });
    expect(approve.className).toMatch(/danger/);
    await userEvent.click(approve);
    await waitFor(() => expect(q('[data-ai-unmatched]')).toBeNull());
    expect(writes(sent)).toEqual([
      { method: 'POST', path: `/api/instances/${FAMILY}/ai/dismiss`, query: '', body: { user: 'giulia', companion: 'nextcloud-mcp' } },
    ]);
    expect(await screen.findByText('giulia dismissed.')).toBeInTheDocument();
  });

  it("a refused dismiss shows in that person's row, not a toast", async () => {
    serve(aiView({ companions: [companion({ unmatched: ['giulia', 'marco'] })] }), {
      [DISMISS]: () => json({ error: 'giulia is not unmatched' }, 404),
    });
    show(stopped);
    await card();
    await userEvent.click(q('[data-ai-dismiss][data-user="giulia"]')!);
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Dismiss' }));
    const row = q('[data-ai-dismiss][data-user="giulia"]')!.closest('li')!;
    await waitFor(() => expect(within(row).getByRole('alert')).toHaveTextContent('giulia is not unmatched'));
    expect(within(row).getByRole('alert')).toHaveAttribute('data-ai-dismiss-error');
    // Not in marco's row, nor at the card's bottom.
    expect(within(q('[data-ai-dismiss][data-user="marco"]')!.closest('li')!).queryByRole('alert')).toBeNull();
    expect(q('[data-ai-result] [role="alert"]')).toBeNull();
  });

  it('Dismiss… is disabled while its POST runs (one POST)', async () => {
    let answer: () => void = () => {};
    const pending = new Promise<void>((r) => {
      answer = r;
    });
    const sent = serve(aiView({ companions: [companion({ unmatched: ['giulia', 'marco'] })] }), {
      [DISMISS]: async () => {
        await pending;
        return json({ status: 'dismissed', instance: FAMILY, user: 'giulia' });
      },
    });
    show(stopped);
    await card();
    await userEvent.click(q('[data-ai-dismiss][data-user="giulia"]')!);
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(writes(sent)).toHaveLength(1));
    expect(q<HTMLButtonElement>('[data-ai-dismiss][data-user="giulia"]')!).toBeDisabled();
    expect(q<HTMLButtonElement>('[data-ai-dismiss][data-user="marco"]')!).toBeDisabled();
    answer();
    await waitFor(() => expect(q<HTMLButtonElement>('[data-ai-dismiss][data-user="marco"]')!).not.toBeDisabled());
    expect(writes(sent)).toHaveLength(1);
  });

  it('companion names render as text', async () => {
    const evil = '<img src=x onerror="alert(1)">';
    serve(
      aiView({
        companions: [
          companion({ name: 'nextcloud-mcp', label: evil, last_error: '<b>boom</b>', unmatched: ['<i>x</i>'], own_rules: true }),
        ],
      })
    );
    show(stopped);
    const c = await card();
    expect(c.querySelector('img, b:not(:is(p > b)), i')).toBeNull();
    expect(within(c).getByRole('heading', { level: 2 })).toHaveTextContent(evil);
    expect(c).toHaveTextContent('Last error: <b>boom</b>');
    expect(q('[data-ai-own-rules]')).toHaveTextContent(evil + ' applies its own rules');
    expect(q('[data-ai-dismiss]')).toHaveAttribute('data-user', '<i>x</i>');
  });

  it('impersonating: Save, Revoke… and Dismiss… are disabled with the reason', async () => {
    serve(aiView({ companions: [companion({ unmatched: ['giulia'] })] }), {}, makeSession({ impersonation: IMPERSONATING }));
    show(stopped);
    const c = await card();
    await waitFor(() => expect(q<HTMLButtonElement>('[data-ai-save]')!.disabled).toBe(true));
    expect(q<HTMLButtonElement>('[data-ai-revoke]')!.disabled).toBe(true);
    expect(q<HTMLButtonElement>('[data-ai-dismiss]')!.disabled).toBe(true);
    expect(q<HTMLInputElement>('[data-ai-revoke-user]')!.disabled).toBe(true);
    expect(c).toHaveTextContent(READ_ONLY_REASON);
  });
});
