/**
 * Plan 7c Task 4: <PathCheck> (was web/folders.js checkPath, checkLine and
 * createAsk): Check path posts /api/folders/check; a missing directory
 * offers Create it, whose ask's Cancel checks again without creating and
 * whose Create checks with create: true. Server text is text.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { PathCheck as PathCheckAnswer } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { PathCheck, EMPTY_PATH } from './path-check';
import { renderStorage, serveStorage } from './test-helpers';

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function answer(o: Partial<PathCheckAnswer> = {}): PathCheckAnswer {
  return {
    path: '/srv/recipes',
    exists: true,
    created: false,
    fs_type: 'ext4',
    acl: true,
    xattr: true,
    files: 12,
    dirs: 1,
    partial: false,
    owners: [],
    summary: '/srv/recipes: a directory, 12 files, 3 MB, owned by 1000:1000. Not inside another shared folder.',
    ...o,
  };
}

const MISSING = answer({ exists: false, files: 0, dirs: 0, summary: '/srv/recipes doesn’t exist on the primary.' });

function Harness({ server = '', roots, initial = '/srv/recipes' }: { server?: string; roots?: string[]; initial?: string }) {
  const [v, setV] = React.useState(initial);
  const [srv, setSrv] = React.useState(server);
  return (
    <>
      <PathCheck value={v} onChange={setV} server={srv} roots={roots} />
      <button type="button" data-test-switch="" onClick={() => setSrv(srv + '-other')}>
        switch
      </button>
    </>
  );
}

const box = () => document.querySelector<HTMLElement>('[data-fd-check-result]')!;

describe('<PathCheck>', () => {
  it('missing path offers Create it, with an ask; Cancel checks again', async () => {
    const answers = [MISSING, MISSING, answer({ created: true, partial: true, problems: ['<b>not</b> an ACL filesystem'] })];
    const sent = serveStorage({ 'POST /api/folders/check': () => json(answers.shift()!) });
    const { container } = renderStorage(<Harness server="srv-garage" roots={['/srv', '/tank']} />);
    await screen.findByLabelText('Host path');
    const input = container.querySelector<HTMLInputElement>('input#fd-path')!;
    expect(screen.getByLabelText('Host path')).toBe(input);
    expect(container.textContent).toContain('Under one of the Hub’s bind roots: /srv, /tank.');
    expect([...container.querySelectorAll('code')].map((c) => c.textContent)).toEqual(['/srv', '/tank']);
    expect(box()).not.toBeNull();
    expect(box().textContent).toBe('');

    await userEvent.click(container.querySelector<HTMLButtonElement>('button[data-fd-check]')!);
    await waitFor(() => expect(box().querySelector('[data-fd-summary]')).not.toBeNull());
    const checks = () => sent.filter((s) => s.path === '/api/folders/check');
    expect(checks().map((s) => s.body)).toEqual([{ path: '/srv/recipes', create: false, server: 'srv-garage' }]);
    expect(box().querySelector('[data-fd-summary]')!.textContent).toBe('/srv/recipes doesn’t exist on the primary.');
    expect(box().querySelector('[data-fd-summary]')!.getAttribute('data-tone')).toBe('warn');
    const ask = box().querySelector<HTMLElement>('[data-fd-create-ask]')!;
    const createIt = ask.querySelector<HTMLButtonElement>('button[data-fd-create]')!;
    expect(createIt.textContent).toBe('Create it');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Create it: the ask replaces the row; nothing is sent yet.
    await userEvent.click(createIt);
    const ask2 = box().querySelector<HTMLElement>('[data-fd-create-ask]')!;
    expect(ask2.querySelector('[data-fd-create]')).toBeNull();
    expect(ask2.textContent).toContain('Create /srv/recipes on the host (an empty directory, nothing else changes)?');
    expect(ask2.querySelector('code')?.textContent).toBe('/srv/recipes');
    const buttons = [...ask2.querySelectorAll('button')].map((b) => b.textContent);
    expect(buttons).toEqual(['Cancel', 'Create']);
    expect(checks()).toHaveLength(1);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Cancel checks again without creating.
    await userEvent.click(ask2.querySelector<HTMLButtonElement>('button[data-fd-create-cancel]')!);
    await waitFor(() => expect(checks()).toHaveLength(2));
    expect(checks()[1]!.body).toEqual({ path: '/srv/recipes', create: false, server: 'srv-garage' });
    await waitFor(() => expect(box().querySelector('button[data-fd-create]')).not.toBeNull());

    // Create checks with create: true.
    await userEvent.click(box().querySelector<HTMLButtonElement>('button[data-fd-create]')!);
    await userEvent.click(box().querySelector<HTMLButtonElement>('button[data-fd-create-go]')!);
    await waitFor(() => expect(checks()).toHaveLength(3));
    expect(checks()[2]!.body).toEqual({ path: '/srv/recipes', create: true, server: 'srv-garage' });
    await waitFor(() => expect(box().textContent).toContain('created'));
    const sum = box().querySelector('[data-fd-summary]')!;
    expect(sum.getAttribute('data-tone')).toBe('warn'); // a problem: not ok
    expect(sum.textContent).toContain('created');
    expect(sum.textContent).toContain('partial');
    expect(box().querySelector('b')).toBeNull();
    expect(box().textContent).toContain('<b>not</b> an ACL filesystem');
    expect(box().querySelector('[data-fd-create-ask]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Editing the path clears the result.
    await userEvent.type(input, 'x');
    expect(box().textContent).toBe('');
  });

  it('an ok directory; an empty path sends nothing; a refusal inline', async () => {
    let refuse = false;
    const sent = serveStorage({
      'POST /api/folders/check': () =>
        refuse ? json({ error: 'path is outside the bind roots' }, 400) : json(answer()),
    });
    const { container } = renderStorage(<Harness initial="  " />);
    await screen.findByLabelText('Host path');
    expect(container.textContent).toContain('Under one of the Hub’s bind roots (HUB_OVERRIDE_BIND_ROOTS).');
    const check = container.querySelector<HTMLButtonElement>('button[data-fd-check]')!;
    await userEvent.click(check);
    expect(box().textContent).toBe(EMPTY_PATH);
    expect(EMPTY_PATH).toBe('Enter a host path first.');
    expect(box().querySelector('[role="alert"]')).not.toBeNull();
    expect(sent.filter((s) => s.path === '/api/folders/check')).toHaveLength(0);

    const input = container.querySelector<HTMLInputElement>('input#fd-path')!;
    await userEvent.clear(input);
    await userEvent.type(input, ' /srv/recipes ');
    await userEvent.click(check);
    await waitFor(() => expect(box().querySelector('[data-fd-summary]')).not.toBeNull());
    expect(sent.filter((s) => s.path === '/api/folders/check')[0]!.body).toEqual({ path: '/srv/recipes', create: false, server: '' });
    expect(box().querySelector('[data-fd-summary]')!.getAttribute('data-tone')).toBe('ok');
    expect(box().querySelector('[data-fd-create-ask]')).toBeNull();

    refuse = true;
    await userEvent.click(check);
    await waitFor(() => expect(box().querySelector('[role="alert"]')?.textContent).toContain('path is outside the bind roots'));
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Another server: the result was for the old one.
    await userEvent.click(container.querySelector<HTMLButtonElement>('[data-test-switch]')!);
    expect(box().textContent).toBe('');
  });

  it('impersonating: Check path still works, Create is the disabled write', async () => {
    const sent = serveStorage({ 'POST /api/folders/check': () => json(MISSING) }, { impersonating: true });
    const { container } = renderStorage(<Harness />);
    await screen.findByLabelText('Host path');
    const check = container.querySelector<HTMLButtonElement>('button[data-fd-check]')!;
    await waitFor(() => expect(check.disabled).toBe(false));
    await userEvent.click(check);
    await waitFor(() => expect(box().querySelector('[data-fd-create]')).not.toBeNull());
    await userEvent.click(box().querySelector<HTMLButtonElement>('button[data-fd-create]')!);
    const go = box().querySelector<HTMLButtonElement>('button[data-fd-create-go]')!;
    await waitFor(() => expect(go.disabled).toBe(true));
    expect(box().textContent).toContain(READ_ONLY_REASON);
    expect(sent.filter((s) => s.path === '/api/folders/check')).toHaveLength(1);
  });
});
