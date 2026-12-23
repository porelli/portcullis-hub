import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { JsonEditor, jsonErrorAt, readJson } from './json';
import type { Reading } from './option-field';
import { Held, opt, renderEditor, serveEditors } from '../../../test/editor-render';
import { AXE_RULES } from '../../../test/test-render';

afterEach(cleanup);

async function retype(ta: HTMLElement, text: string) {
  await userEvent.clear(ta);
  await userEvent.click(ta);
  await userEvent.paste(text);
}

describe('<JsonEditor>', () => {
  it('each data-part renders and reports canonical values', async () => {
    serveEditors();
    const seen: Reading[] = [];
    const rows = opt('table', { label: 'Rows' });
    const { container } = renderEditor(<Held Ed={JsonEditor} o={rows} initial={[{ a: 1 }]} seen={seen} />);
    const ta = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Rows' });
    expect(ta).toHaveAttribute('data-part', 'json');
    expect(ta).toHaveAttribute('placeholder', '[{"column": "value"}]');
    expect(ta.value).toBe(JSON.stringify([{ a: 1 }], null, 1));
    await retype(ta, '[{"a": 2}, {"b": "x"}]');
    expect(seen.at(-1)).toEqual({ value: [{ a: 2 }, { b: 'x' }] });
    await userEvent.clear(ta);
    expect(seen.at(-1)).toEqual({ value: null, empty: true });
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('json shows the parse error at line and column', async () => {
    serveEditors();
    const seen: Reading[] = [];
    const { container } = renderEditor(<Held Ed={JsonEditor} o={opt('table')} initial={null} seen={seen} />);
    const ta = await screen.findByRole('textbox');
    await retype(ta, '[\n {"a": 1,}\n]');
    const want = 'Not valid JSON: unexpected “}” at line 2, column 10.';
    expect(seen.at(-1)).toEqual({ error: want });
    const err = container.querySelector('[data-err-local]')!;
    expect(err).toHaveAttribute('role', 'alert');
    expect(err).toHaveTextContent(want);
    expect(ta).toHaveAttribute('aria-invalid', 'true');
    await retype(ta, '[1');
    expect(seen.at(-1)).toEqual({ error: 'Not valid JSON: unexpected end at line 1, column 3.' });
    await retype(ta, '[1]');
    expect(container.querySelector('[data-err-local]')).toBeNull();
  });

  it('jsonErrorAt finds the first error', () => {
    expect(jsonErrorAt('{"a" 1}')).toEqual({ message: 'expected “:”', line: 1, column: 6 });
    expect(jsonErrorAt('tru')).toEqual({ message: 'unexpected end', line: 1, column: 4 });
    expect(jsonErrorAt('[1, 2] x')).toEqual({ message: 'unexpected “x”', line: 1, column: 8 });
    expect(jsonErrorAt('"a\nb"')).toEqual({ message: 'unexpected line break in a string', line: 1, column: 3 });
    expect(jsonErrorAt('01')).toEqual({ message: 'unexpected “1”', line: 1, column: 2 });
    expect(jsonErrorAt('{"a": [1, {"b": null}], "c": -1.5e3, "d": "\\u00e9\\n"}')).toBeNull();
    expect(jsonErrorAt('{ }')).toBeNull();
    expect(jsonErrorAt('[1,]')).toEqual({ message: 'unexpected “]”', line: 1, column: 4 });
    expect(jsonErrorAt('{"a": {"b": [1, {"c": 2}}]}')).toEqual({ message: 'unexpected “}”', line: 1, column: 25 });
  });

  it('very deep nesting is located without a stack overflow', () => {
    const n = 200_000;
    expect(jsonErrorAt('['.repeat(n))).toEqual({ message: 'unexpected end', line: 1, column: n + 1 });
    expect(jsonErrorAt('[{"a":'.repeat(n) + '1' + '}]'.repeat(n))).toBeNull();
    // The editor's reading never throws out of onChange.
    expect(readJson('{"a":'.repeat(n))).toEqual({ error: `Not valid JSON: unexpected end at line 1, column ${5 * n + 1}.` });
  });
});
