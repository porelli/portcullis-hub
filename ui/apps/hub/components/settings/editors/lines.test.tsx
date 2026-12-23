import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { LinesEditor } from './lines';
import type { Reading } from './option-field';
import { Held, opt, renderEditor, serveEditors } from '../../../test/editor-render';
import { AXE_RULES } from '../../../test/test-render';

afterEach(cleanup);

describe('<LinesEditor>', () => {
  it('each data-part renders and reports canonical values', async () => {
    serveEditors();
    const seen: Reading[] = [];
    const domains = opt('list', { label: 'Trusted domains' });
    const { container } = renderEditor(<Held Ed={LinesEditor} o={domains} initial={['a.example', 'b.example']} seen={seen} />);
    const ta = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Trusted domains' });
    expect(ta).toHaveAttribute('data-part', 'lines');
    expect(ta).toHaveAttribute('placeholder', 'one per line');
    expect(ta).not.toHaveAttribute('data-pick');
    expect(ta.value).toBe('a.example\nb.example');
    await userEvent.type(ta, '\n  c.example \n');
    // Trimmed, empty lines dropped; the text stays as typed.
    expect(seen.at(-1)).toEqual({ value: ['a.example', 'b.example', 'c.example'] });
    expect(ta.value).toBe('a.example\nb.example\n  c.example \n');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('a list of ints takes whole numbers', async () => {
    serveEditors();
    const seen: Reading[] = [];
    renderEditor(<Held Ed={LinesEditor} o={opt('list', { items: { type: 'int' } })} initial={[1]} seen={seen} />);
    const ta = await screen.findByRole('textbox');
    await userEvent.type(ta, '\n2');
    expect(seen.at(-1)).toEqual({ value: [1, 2] });
    await userEvent.type(ta, '\nx');
    expect(seen.at(-1)).toEqual({ error: 'whole numbers, one per line' });
  });

  it('groups and users lists pick from the directory', async () => {
    serveEditors();
    const { container } = renderEditor(
      <>
        <Held Ed={LinesEditor} o={opt('groups', { label: 'Groups' })} initial={[]} seen={[]} />
        <Held Ed={LinesEditor} o={opt('users', { label: 'People' })} initial={[]} seen={[]} />
      </>
    );
    await screen.findByRole('textbox', { name: 'Groups' });
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    const g = container.querySelector('[data-pick="group"]')!;
    const p = container.querySelector('[data-pick="person"]')!;
    expect(g).toHaveAttribute('data-part', 'lines');
    expect(g).not.toHaveAttribute('data-pick-population');
    expect(p).toHaveAttribute('data-part', 'lines');
    expect(p).toHaveAttribute('data-pick-population');
  });
});
