import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { TextEditor } from './text';
import type { Reading } from './option-field';
import { Held, opt, renderEditor, serveEditors } from '../../../test/editor-render';
import { AXE_RULES } from '../../../test/test-render';

afterEach(cleanup);

describe('<TextEditor>', () => {
  it('each data-part renders and reports canonical values', async () => {
    serveEditors();
    const seen: Reading[] = [];
    const wg = opt('string', { label: 'Workgroup', max_len: 15 });
    const { container } = renderEditor(
      <Held Ed={TextEditor} o={wg} initial="FAMILY" seen={seen} placeholder="default: WORKGROUP" />
    );
    const t = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Workgroup' });
    expect(t).toHaveAttribute('data-part', 'text');
    expect(t).toHaveAttribute('maxlength', '15');
    expect(t).toHaveAttribute('spellcheck', 'false');
    expect(t).toHaveAttribute('placeholder', 'default: WORKGROUP');
    expect(t).not.toHaveAttribute('data-pick');
    expect(t.value).toBe('FAMILY');
    await userEvent.type(t, 'X');
    expect(seen.at(-1)).toEqual({ value: 'FAMILYX' });
    await userEvent.clear(t);
    expect(seen.at(-1)).toEqual({ value: null, empty: true });
    expect(t.value).toBe('');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('an emptied field shows the value given back once it loses the focus', async () => {
    serveEditors();
    // The caller shows the template default (5) for an emptied value.
    function Mapped() {
      const [v, setV] = React.useState<unknown>('7');
      return (
        <>
          <TextEditor o={opt('string', { label: 'Port' })} value={v === null ? '5' : v} onChange={(r) => setV(r.value)} />
          <button type="button">elsewhere</button>
        </>
      );
    }
    renderEditor(<Mapped />);
    const t = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Port' });
    await userEvent.clear(t);
    // No jump while typing...
    expect(t.value).toBe('');
    await userEvent.type(t, '1');
    expect(t.value).toBe('1');
    await userEvent.clear(t);
    // ...the default once the field is left.
    await userEvent.click(screen.getByRole('button', { name: 'elsewhere' }));
    expect(t.value).toBe('5');
  });

  it('a group field picks a group', async () => {
    serveEditors();
    const { container } = renderEditor(<Held Ed={TextEditor} o={opt('group', { label: 'Admins' })} initial={null} seen={[]} />);
    await screen.findByRole('combobox', { name: 'Admins' });
    expect(container.querySelector('[data-part="text"]')).toHaveAttribute('data-pick', 'group');
  });
});
