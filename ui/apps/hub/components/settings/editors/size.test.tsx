import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { DurationEditor, SizeEditor } from './size';
import type { Reading } from './option-field';
import { Held, opt, renderEditor, serveEditors } from '../../../test/editor-render';
import { AXE_RULES } from '../../../test/test-render';

afterEach(cleanup);

const GiB = 2 ** 30;

describe('<SizeEditor>', () => {
  it('each data-part renders and reports canonical values', async () => {
    serveEditors();
    const seen: Reading[] = [];
    const quota = opt('size', { label: 'Quota', allow_unlimited: true, min: '1GiB' });
    const { container } = renderEditor(<Held Ed={SizeEditor} o={quota} initial={10 * GiB} seen={seen} />);
    const num = await screen.findByRole<HTMLInputElement>('spinbutton', { name: 'Quota' });
    const unit = container.querySelector<HTMLSelectElement>('[data-part="unit"]')!;
    const unl = container.querySelector<HTMLInputElement>('[data-part="unl"]')!;
    expect(num).toHaveAttribute('data-part', 'num');
    expect(num.value).toBe('10');
    expect(unit.value).toBe('GiB');
    expect([...unit.options].map((x) => x.value)).toEqual(['MiB', 'GiB', 'TiB']);
    expect(unl).not.toBeChecked();

    await userEvent.clear(num);
    expect(seen.at(-1)).toEqual({ error: 'enter a size' });
    expect(container.querySelector('[data-err-local]')).toHaveTextContent('enter a size');
    await userEvent.type(num, '1.5');
    expect(seen.at(-1)).toEqual({ value: 1.5 * GiB });
    expect(container.querySelector('[data-err-local]')).toBeNull();
    // The number stays as typed while the unit changes the bytes.
    await userEvent.selectOptions(unit, 'TiB');
    expect(seen.at(-1)).toEqual({ value: 1.5 * 2 ** 40 });
    expect(num.value).toBe('1.5');
    await userEvent.selectOptions(unit, 'MiB');
    expect(seen.at(-1)).toEqual({ error: 'at least 1 GiB' });
    expect(container.querySelector('[data-err-local]')).toHaveAttribute('role', 'alert');

    await userEvent.click(unl);
    expect(seen.at(-1)).toEqual({ value: 'unlimited' });
    expect(num).toBeDisabled();
    await userEvent.click(unl);
    expect(num).not.toBeDisabled();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('shows unlimited checked and refuses a step it misses', async () => {
    serveEditors();
    const seen: Reading[] = [];
    const o = opt('size', { label: 'Cache', allow_unlimited: true, step: '1GiB' });
    const { container } = renderEditor(<Held Ed={SizeEditor} o={o} initial="unlimited" seen={seen} />);
    const num = await screen.findByRole<HTMLInputElement>('spinbutton', { name: 'Cache' });
    expect(container.querySelector('[data-part="unl"]')).toBeChecked();
    expect(num).toBeDisabled();
    expect(num.value).toBe('');
    await userEvent.click(container.querySelector('[data-part="unl"]')!);
    await userEvent.type(num, '1.5');
    expect(seen.at(-1)).toEqual({ error: 'must be a multiple of 1 GiB' });
    // No unlimited box without allow_unlimited; 512 MiB shows in MiB.
    cleanup();
    serveEditors();
    const { container: c2 } = renderEditor(<Held Ed={SizeEditor} o={opt('size')} initial={512 * 2 ** 20} seen={[]} />);
    const n2 = await screen.findByRole<HTMLInputElement>('spinbutton');
    expect(c2.querySelector('[data-part="unl"]')).toBeNull();
    expect(n2.value).toBe('512');
    expect(c2.querySelector<HTMLSelectElement>('[data-part="unit"]')!.value).toBe('MiB');
  });
});

describe('<DurationEditor>', () => {
  it('each data-part renders and reports canonical values', async () => {
    serveEditors();
    const seen: Reading[] = [];
    const keep = opt('duration', { label: 'Keep for' });
    const { container } = renderEditor(<Held Ed={DurationEditor} o={keep} initial={129600} seen={seen} />);
    const num = await screen.findByRole<HTMLInputElement>('spinbutton', { name: 'Keep for' });
    const unit = container.querySelector<HTMLSelectElement>('[data-part="unit"]')!;
    // 1d12h: the largest unit it is a whole number of.
    expect(num.value).toBe('36');
    expect(unit.value).toBe('h');
    expect([...unit.options].map((x) => x.text)).toEqual(['seconds', 'minutes', 'hours', 'days']);
    await userEvent.clear(num);
    expect(seen.at(-1)).toEqual({ error: 'enter a duration' });
    await userEvent.type(num, '2');
    await userEvent.selectOptions(unit, 'd');
    expect(seen.at(-1)).toEqual({ value: 172800 });
    await userEvent.selectOptions(unit, 's');
    await userEvent.clear(num);
    await userEvent.type(num, '1.5');
    expect(seen.at(-1)).toEqual({ error: 'whole seconds only' });
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
