import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { ContainerShell } from './container-shell';
import { AXE_RULES, stubWide, type Sent } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { FAMILY } from '../../test/fixtures/instance';
import { IMPERSONATING, json, makeSession, type Route } from '../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const EXEC = `/api/templates/exec/${FAMILY}`;
const q = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const posts = (sent: Sent[]) => sent.filter((s) => s.method === 'POST');

function serve(route: Route, session?: ReturnType<typeof makeSession>) {
  return servePage({ session, routes: { [`POST ${EXEC}`]: route } });
}

describe('<ContainerShell>', () => {
  it('shell runs and shows the output as text', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => vi.spyOn(console, k));
    let n = 0;
    const sent = serve(() =>
      n++ === 0
        ? json({ output: '<b>hi</b> <img src=x onerror=alert(1)>\n', exitCode: 0 })
        : json({ output: 'nope\n', exitCode: 2 })
    );
    const { container } = renderPage(<ContainerShell id={FAMILY} services={['app', 'db']} />);
    await screen.findByRole('button', { name: 'Run' });
    expect(container).toHaveTextContent('Runs one command in a container (no interactive programs). Audited.');
    const svc = q<HTMLSelectElement>('[data-x-term-svc]')!;
    expect([...svc.options].map((o) => o.value)).toEqual(['app', 'db']);
    expect(svc).toHaveAccessibleName('Service');
    const cmd = q<HTMLInputElement>('[data-x-term-cmd]')!;
    expect(cmd).toHaveAccessibleName('Command');
    expect(cmd).toHaveAttribute('placeholder', 'command…');
    const out = q('[data-x-term-out]')!;
    expect(out.tagName).toBe('PRE');

    // An empty command sends nothing.
    await userEvent.click(screen.getByRole('button', { name: 'Run' }));
    expect(posts(sent)).toEqual([]);

    await userEvent.selectOptions(svc, 'db');
    await userEvent.type(cmd, 'echo "<b>hi</b>"');
    await userEvent.click(screen.getByRole('button', { name: 'Run' }));
    await waitFor(() => expect(posts(sent)).toHaveLength(1));
    expect(posts(sent)[0]).toMatchObject({ path: EXEC, body: { service: 'db', command: 'echo "<b>hi</b>"' } });
    await waitFor(() => expect(out.textContent).toContain('<b>hi</b> <img src=x onerror=alert(1)>'));
    expect(out.textContent).toContain('db $ echo "<b>hi</b>"');
    expect(out.querySelector('b, img')).toBeNull();
    expect(cmd.value).toBe('');

    // Enter runs too; a non-zero exit is said.
    await userEvent.type(cmd, 'false{Enter}');
    await waitFor(() => expect(out.textContent).toContain('[exit 2]'));
    expect(posts(sent)[1]).toMatchObject({ body: { service: 'db', command: 'false' } });
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Nothing of the commands or their output went to the console.
    for (const s of spies) for (const call of s.mock.calls) expect(JSON.stringify(call)).not.toMatch(/hi|false|nope/);
  });

  it('a refused run shows inline', async () => {
    serve(() => json({ error: 'service "db" is not running' }, 502));
    const { container } = renderPage(<ContainerShell id={FAMILY} services={['app', 'db']} />);
    await screen.findByRole('button', { name: 'Run' });
    await userEvent.type(q<HTMLInputElement>('[data-x-term-cmd]')!, 'ls{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('Error: service "db" is not running');
    expect(q('[data-x-term-out]')!.textContent).toContain('app $ ls');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('while impersonating, Run is off with the reason', async () => {
    const sent = serve(() => json({ output: '', exitCode: 0 }), makeSession({ impersonation: IMPERSONATING }));
    renderPage(<ContainerShell id={FAMILY} services={['app']} />);
    const run = await screen.findByRole('button', { name: 'Run' });
    await waitFor(() => expect(run).toBeDisabled());
    expect(document.body).toHaveTextContent('Read-only while impersonating');
    // The reason is below the dark terminal (theme colours), and Run points at it.
    const reason = q('[data-read-only-reason]')!;
    expect(reason).toHaveTextContent('Read-only while impersonating');
    expect(q('[data-x-term-out]')!.parentElement).not.toContainElement(reason);
    expect(run.getAttribute('aria-describedby')?.split(/\s+/)).toContain(reason.id);
    await userEvent.type(q<HTMLInputElement>('[data-x-term-cmd]')!, 'ls{Enter}');
    expect(posts(sent)).toEqual([]);
  });

  it('the shell is the dark terminal in both themes (the log viewer palette, R43)', async () => {
    serve(() => json({ output: 'ok\n', exitCode: 0 }));
    renderPage(<ContainerShell id={FAMILY} services={['app']} />);
    await screen.findByRole('button', { name: 'Run' });
    await userEvent.type(q<HTMLInputElement>('[data-x-term-cmd]')!, 'ls{Enter}');
    await waitFor(() => expect(q('[data-x-term-out]')!.textContent).toContain('ok'));
    const out = q('[data-x-term-out]')!;
    const box = out.parentElement!;
    // Fixed palette classes, never the theme's tokens.
    expect(box.className).toContain('bg-neutral-950');
    expect(box.className).toContain('text-neutral-200');
    expect(box.className).toContain('border-neutral-700');
    expect(box.className).not.toMatch(/\b(bg-surface|text-text\b)/);
    expect(out.querySelector('span')!.className).toContain('text-teal-300');
    for (const sel of ['[data-x-term-svc]', '[data-x-term-cmd]']) {
      const el = q(sel)!;
      expect(el.className, sel).toContain('bg-neutral-950');
      expect(el.className, sel).toContain('text-neutral-200');
      expect(el.className, sel).not.toMatch(/\bbg-surface\b/);
    }
  });
});
