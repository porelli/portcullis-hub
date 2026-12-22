/**
 * The shipped woff2 subsets carry the arrows the UI prints (← ↑ → ↓ ↗ ↩),
 * read from each file's cmap. fonts/subset.sh regenerates the files.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { create, type Font } from 'fontkit';

const fontsDir = join(__dirname, 'fonts');
const files = ['inter-latin-wght-normal.woff2', 'jetbrains-mono-latin-wght-normal.woff2'];
const arrows = [0x2190, 0x2191, 0x2192, 0x2193, 0x2197, 0x21a9];

function open(file: string): Font {
  const font = create(readFileSync(join(fontsDir, file)));
  if (!('characterSet' in font)) throw new Error(`${file}: a collection, not one font`);
  return font;
}

const hex = (cp: number) => `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;

describe.each(files)('%s', (file) => {
  it('is a woff2 font with a variable wght axis', () => {
    const font = open(file);
    expect(font.type).toBe('WOFF2');
    expect(Object.keys(font.variationAxes)).toEqual(['wght']);
  });

  it('maps every arrow the UI uses', () => {
    const covered = new Set(open(file).characterSet);
    const missing = arrows.filter((cp) => !covered.has(cp)).map(hex);
    expect(missing).toEqual([]);
  });

  it('keeps the printable ASCII range', () => {
    const covered = new Set(open(file).characterSet);
    const missing: string[] = [];
    for (let cp = 0x20; cp <= 0x7e; cp++) if (!covered.has(cp)) missing.push(hex(cp));
    expect(missing).toEqual([]);
  });
});
