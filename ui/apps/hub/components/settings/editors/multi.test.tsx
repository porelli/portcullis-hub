import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { MultiEditor } from './multi';
import type { Reading } from './option-field';
import { Held, opt, renderEditor, serveEditors } from '../../../test/editor-render';
import { AXE_RULES } from '../../../test/test-render';

afterEach(cleanup);

const apps = opt('multi_enum', {
  label: 'Apps',
  options: [
    { value: 'mail', label: 'Mail' },
    { value: 'cal', label: 'Calendar' },
    { value: 'files', label: '' },
  ],
});

describe('<MultiEditor>', () => {
  it('each data-part renders and reports canonical values', async () => {
    serveEditors();
    const seen: Reading[] = [];
    const { container } = renderEditor(<Held Ed={MultiEditor} o={apps} initial={['files']} seen={seen} />);
    await screen.findByRole('group', { name: 'Apps' });
    const boxes = container.querySelectorAll<HTMLInputElement>('[data-part="multi"]');
    expect([...boxes].map((b) => b.value)).toEqual(['mail', 'cal', 'files']);
    // A choice without a label shows its value.
    expect(screen.getByRole('checkbox', { name: 'files' })).toBeChecked();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Mail' }));
    // The checked choices in the options' order.
    expect(seen).toEqual([{ value: ['mail', 'files'] }]);
    await userEvent.click(screen.getByRole('checkbox', { name: 'files' }));
    expect(seen.at(-1)).toEqual({ value: ['mail'] });
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
