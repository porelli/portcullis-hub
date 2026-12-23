import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { BoolEditor } from './bool';
import type { Reading } from './option-field';
import { Held, opt, renderEditor, serveEditors } from '../../../test/editor-render';
import { AXE_RULES } from '../../../test/test-render';
import { IMPERSONATING, makeSession } from '../../../../../packages/ui/test/session-fixture';

afterEach(cleanup);

describe('<BoolEditor>', () => {
  it('each data-part renders and reports canonical values', async () => {
    serveEditors();
    const seen: Reading[] = [];
    const { container } = renderEditor(<Held Ed={BoolEditor} o={opt('bool', { label: 'Time Machine' })} initial={false} seen={seen} />);
    const sw = await screen.findByRole('switch', { name: 'Time Machine' });
    expect(sw).toHaveAttribute('data-part', 'bool');
    expect(sw).not.toBeChecked();
    expect(container).toHaveTextContent('off');
    await userEvent.click(sw);
    expect(seen).toEqual([{ value: true }]);
    expect(sw).toBeChecked();
    expect(container).toHaveTextContent('on');
    await userEvent.click(sw);
    expect(seen.at(-1)).toEqual({ value: false });
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('is disabled while impersonating', async () => {
    serveEditors({}, makeSession({ impersonation: IMPERSONATING }));
    const seen: Reading[] = [];
    renderEditor(<Held Ed={BoolEditor} o={opt('bool')} initial={true} seen={seen} />);
    expect(await screen.findByRole('switch')).toBeDisabled();
  });
});
