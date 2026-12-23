import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { FIX_FIRST, SaveBar, type SaveBarProps } from './save-bar';
import { renderEditor, serveEditors } from '../../test/editor-render';
import { AXE_RULES } from '../../test/test-render';
import { IMPERSONATING, makeSession } from '../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const props = (o: Partial<SaveBarProps> = {}): SaveBarProps => ({
  dirty: true,
  saving: false,
  effect: 'Saving reloads Samba · Home',
  records: ['Adds the share Untitled (not served until it has a name)', 'Removes the share Old scans: 3 people lose access to it'],
  changes: 'Quota: 2 people get a new value',
  blocked: false,
  error: '',
  onDiscard: () => {},
  ...o,
});

const q = (sel: string) => document.querySelector<HTMLElement>(sel);

/** A host whose bar props the test sets (the bar keeps its nodes across them). */
const ctl: { set: (p: SaveBarProps) => void } = { set: () => {} };
const setProps = (p: SaveBarProps) => ctl.set(p);
function Host({ initial }: { initial: SaveBarProps }) {
  const [p, set] = React.useState(initial);
  React.useEffect(() => {
    ctl.set = set;
  }, [set]);
  return (
    <form onSubmit={(e) => e.preventDefault()}>
      <SaveBar {...p} />
    </form>
  );
}

async function mount(p: SaveBarProps) {
  const r = renderEditor(<Host initial={p} />);
  await waitFor(() => {
    if (!q('[data-ps-bar]')) throw new Error('no bar');
  });
  return r;
}

describe('<SaveBar>', () => {
  it('shows the effect, the record lines, the changes and the blocking error', async () => {
    serveEditors();
    const onDiscard = vi.fn();
    const { container } = await mount(props({ onDiscard, blocked: true }));
    expect(q('[data-ps-bar]')).toHaveClass('sticky', 'bottom-0');
    expect(q('[data-ps-effect]')).toHaveTextContent('Saving reloads Samba · Home');
    expect(Array.from(document.querySelectorAll('[data-ps-records] li')).map((l) => l.textContent)).toEqual(props().records);
    expect(q('[data-ps-changes]')).toHaveTextContent('Quota: 2 people get a new value');
    expect(q('[data-ps-bar-text]')).toHaveTextContent(FIX_FIRST);
    expect(q('[data-ps-bar-error]')).toBeNull();
    const save = q('[data-action="save"]') as HTMLButtonElement;
    const discard = q('[data-action="discard"]') as HTMLButtonElement;
    expect(save).toHaveAttribute('type', 'submit');
    expect(save).toBeEnabled();
    await userEvent.click(discard);
    expect(onDiscard).toHaveBeenCalledTimes(1);
    // The phone: two equal buttons across the width.
    expect(save).toHaveClass('flex-1');
    expect(discard).toHaveClass('flex-1');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // The server's refusal, with Reload after a 409; the buttons keep their nodes.
    const onReload = vi.fn();
    React.act(() => setProps(props({ error: 'Refused (409): see Quota.', stale: true, onReload })));
    expect(q('[data-action="save"]')).toBe(save);
    expect(q('[data-action="discard"]')).toBe(discard);
    expect(q('[data-ps-bar-error]')).toHaveTextContent('Refused (409): see Quota.');
    expect(q('[data-ps-bar-text]')).not.toHaveTextContent(FIX_FIRST);
    await userEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(onReload).toHaveBeenCalledTimes(1);
    // Not a 409: no Reload.
    React.act(() => setProps(props({ error: 'Error 500: boom' })));
    expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull();
  });

  it('no changes, saving, and read-only', async () => {
    serveEditors({}, makeSession({ impersonation: IMPERSONATING }));
    await mount(props({ dirty: false }));
    expect(q('[data-ps-bar-text]')).toHaveTextContent('No unsaved changes.');
    expect(q('[data-ps-effect]')).toBeNull();
    expect(q('[data-action="save"]')).toBeDisabled();
    expect(q('[data-action="discard"]')).toBeDisabled();
    React.act(() => setProps(props({ saving: true })));
    expect(q('[data-ps-bar-text]')).toHaveTextContent('Saving — a reload can take up to 10 seconds…');
    expect(q('[data-ps-bar]')).toHaveAttribute('aria-busy', 'true');
    expect(q('[data-action="save"]')).toHaveTextContent('Saving…');
    React.act(() => setProps(props()));
    // Impersonating: both disabled with the reason, even with a draft.
    await screen.findAllByText(READ_ONLY_REASON);
    expect(q('[data-action="save"]')).toBeDisabled();
    expect(q('[data-action="save"]')).toHaveAttribute('title', READ_ONLY_REASON);
    expect(q('[data-action="discard"]')).toBeDisabled();
  });
});
