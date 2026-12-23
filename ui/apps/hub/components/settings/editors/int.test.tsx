import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { IntEditor } from './int';
import type { Reading } from './option-field';
import { Held, opt, renderEditor, serveEditors } from '../../../test/editor-render';
import { AXE_RULES } from '../../../test/test-render';

afterEach(cleanup);

describe('<IntEditor>', () => {
  it('each data-part renders and reports canonical values', async () => {
    serveEditors();
    const seen: Reading[] = [];
    const workers = opt('int', { label: 'Workers', min: 2, max: 20, step: 2, unit: 'processes' });
    const { container } = renderEditor(<Held Ed={IntEditor} o={workers} initial={4} seen={seen} />);
    const n = await screen.findByRole<HTMLInputElement>('spinbutton', { name: 'Workers' });
    expect(n).toHaveAttribute('data-part', 'int');
    expect(n).toHaveAttribute('min', '2');
    expect(n).toHaveAttribute('max', '20');
    expect(n).toHaveAttribute('step', '2');
    expect(n.value).toBe('4');
    expect(container).toHaveTextContent('processes');

    await userEvent.clear(n);
    expect(seen.at(-1)).toEqual({ value: null, empty: true });
    await userEvent.type(n, '8');
    expect(seen.at(-1)).toEqual({ value: 8 });
    await userEvent.clear(n);
    await userEvent.type(n, '7');
    expect(seen.at(-1)).toEqual({ error: 'in steps of 2' });
    await userEvent.clear(n);
    await userEvent.type(n, '0');
    expect(seen.at(-1)).toEqual({ error: 'at least 2' });
    await userEvent.clear(n);
    await userEvent.type(n, '22');
    expect(seen.at(-1)).toEqual({ error: 'at most 20' });
    await userEvent.clear(n);
    await userEvent.type(n, '2.5');
    expect(seen.at(-1)).toEqual({ error: 'a whole number' });
    expect(container.querySelector('[data-err-local]')).toHaveTextContent('a whole number');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
