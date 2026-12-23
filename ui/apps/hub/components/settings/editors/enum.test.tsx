import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { EnumEditor } from './enum';
import type { Reading } from './option-field';
import { Held, opt, renderEditor, serveEditors } from '../../../test/editor-render';
import { AXE_RULES } from '../../../test/test-render';

afterEach(cleanup);

const proto = opt('enum', {
  label: 'Protocol',
  options: [
    { value: 'smb3', label: 'SMB 3 only' },
    { value: 'smb2', label: 'SMB 2 and 3' },
  ],
});

describe('<EnumEditor>', () => {
  it('each data-part renders and reports canonical values', async () => {
    serveEditors();
    const seen: Reading[] = [];
    const { container } = renderEditor(<Held Ed={EnumEditor} o={proto} initial="smb3" seen={seen} />);
    const group = await screen.findByRole('radiogroup', { name: 'Protocol' });
    expect(group).toHaveAttribute('data-part', 'enum');
    expect(screen.getByRole('radio', { name: 'SMB 3 only' })).toBeChecked();
    await userEvent.click(screen.getByRole('radio', { name: 'SMB 2 and 3' }));
    expect(seen).toEqual([{ value: 'smb2' }]);
    expect(screen.getByRole('radio', { name: 'SMB 2 and 3' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'SMB 3 only' })).not.toBeChecked();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
