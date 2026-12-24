import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { mdNodes } from '../lib/doctor/md';

afterEach(() => cleanup());

const shown = (text: string) => render(<p>{mdNodes(text)}</p>).container.firstElementChild as HTMLElement;

describe('mdNodes', () => {
  it('code and emphasis only, everything else text', () => {
    const p = shown('<img src=x onerror=alert(1)> *x* `y`');
    expect(p.querySelectorAll('*')).toHaveLength(2);
    expect(p.querySelectorAll('em')).toHaveLength(1);
    expect(p.querySelectorAll('code')).toHaveLength(1);
    expect(p.querySelector('img')).toBeNull();
    expect(p.querySelector('em')).toHaveTextContent('x');
    expect(p.querySelector('code')).toHaveTextContent('y');
    expect(p.textContent).toBe('<img src=x onerror=alert(1)> x y');

    const b = shown('a `b');
    expect(b.querySelectorAll('*')).toHaveLength(0);
    expect(b.textContent).toBe('a `b');
  });

  it('follows the old regexes: code first, then emphasis outside code', () => {
    const p = shown('run `a*b*c` then *read it* and * not this*');
    expect(p.querySelectorAll('code')).toHaveLength(1);
    expect(p.querySelector('code')!.textContent).toBe('a*b*c');
    expect(p.querySelector('code em')).toBeNull();
    expect(p.querySelectorAll('em')).toHaveLength(1);
    expect(p.querySelector('em')!.textContent).toBe('read it');
    expect(p.textContent).toBe('run a*b*c then read it and * not this*');
  });

  it('plain text and empty text', () => {
    expect(mdNodes('')).toEqual([]);
    expect(mdNodes('just words')).toEqual(['just words']);
  });
});
