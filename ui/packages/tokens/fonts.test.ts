/**
 * The shipped woff2 subsets carry the arrows the UI prints (← ↑ → ↓ ↗ ↩),
 * read from each file's cmap with the dependency-free reader in woff2.ts.
 * fonts/subset.sh regenerates the files.
 */
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync } from 'node:zlib';
import { cmapCodepoints, fvarAxes, readWoff2, table } from './woff2';

const here = dirname(fileURLToPath(import.meta.url));
const arrows = [0x2190, 0x2191, 0x2192, 0x2193, 0x2197, 0x21a9];
const hex = (cp: number) => `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
const missingArrows = (cps: Set<number>) => arrows.filter((cp) => !cps.has(cp)).map(hex);

function coverage(buf: Buffer) {
  const tables = readWoff2(buf);
  return { cps: cmapCodepoints(table(tables, 'cmap')), axes: fvarAxes(table(tables, 'fvar')) };
}

// mapped = the count fontTools' getBestCmap() gives for each file (a check
// on the reader itself).
const fonts = [
  { file: 'inter-latin-wght-normal.woff2', mapped: 256 },
  { file: 'jetbrains-mono-latin-wght-normal.woff2', mapped: 262 },
];

describe.each(fonts)('$file', ({ file, mapped }) => {
  const { cps, axes } = coverage(readFileSync(join(here, 'fonts', file)));

  it('keeps the variable wght axis, and only it', () => {
    expect(axes).toEqual(['wght']);
  });

  it('maps every arrow the UI uses', () => {
    expect(missingArrows(cps)).toEqual([]);
  });

  it('keeps the printable ASCII range', () => {
    const missing: string[] = [];
    for (let cp = 0x20; cp <= 0x7e; cp++) if (!cps.has(cp)) missing.push(hex(cp));
    expect(missing).toEqual([]);
  });

  it('maps as many codepoints as fontTools reads', () => {
    expect(cps.size).toBe(mapped);
  });
});

/** A one-table WOFF2 (§4-5) holding a format 4 cmap for the given codepoints. */
function syntheticWoff2(codepoints: number[]): Buffer {
  const segs = [...codepoints.map((c) => [c, c] as const), [0xffff, 0xffff] as const];
  const n = segs.length;
  const sub = Buffer.alloc(16 + n * 8);
  sub.writeUInt16BE(4, 0);
  sub.writeUInt16BE(sub.length, 2);
  sub.writeUInt16BE(n * 2, 6);
  segs.forEach(([start, end], s) => {
    sub.writeUInt16BE(end, 14 + s * 2);
    sub.writeUInt16BE(start, 16 + n * 2 + s * 2);
    // idDelta maps codepoint i to glyph i + 1; the 0xFFFF segment to .notdef.
    const delta = start === 0xffff ? 1 : ((s + 1 - start) << 16) >> 16;
    sub.writeInt16BE(delta, 16 + n * 4 + s * 2);
  });
  const head = Buffer.alloc(12);
  head.writeUInt16BE(1, 2); // one encoding record
  head.writeUInt16BE(3, 4); // Windows
  head.writeUInt16BE(1, 6); // Unicode BMP
  head.writeUInt32BE(12, 8);
  const cmap = Buffer.concat([head, sub]);

  const compressed = brotliCompressSync(cmap);
  const dir = Buffer.from([0x00, cmap.length]); // cmap (index 0), null transform; length < 128
  const header = Buffer.alloc(48);
  header.write('wOF2', 0, 'latin1');
  header.writeUInt32BE(0x00010000, 4);
  header.writeUInt32BE(48 + dir.length + compressed.length, 8);
  header.writeUInt16BE(1, 12);
  header.writeUInt32BE(12 + 16 + cmap.length, 16);
  header.writeUInt32BE(compressed.length, 20);
  return Buffer.concat([header, dir, compressed]);
}

describe('the cmap check', () => {
  it('reports the arrows a font lacks', () => {
    const font = syntheticWoff2([0x41, 0x2191, 0x2193]);
    const cps = cmapCodepoints(table(readWoff2(font), 'cmap'));
    expect([...cps].sort((a, b) => a - b)).toEqual([0x41, 0x2191, 0x2193]);
    expect(missingArrows(cps)).toEqual(['U+2190', 'U+2192', 'U+2197', 'U+21A9']);
  });

  // The files Task 5b replaced (fontsource 5.3.x, from 8afc474b), by git blob
  // id. A shallow clone (CI) lacks them; the synthetic test above still runs.
  const old = [
    { file: 'inter-latin-wght-normal.woff2', blob: '808ce167a5ad86f09a4989773cdab7a40d3bb590', mapped: 230 },
    { file: 'jetbrains-mono-latin-wght-normal.woff2', blob: 'cd5102a44c763f1cfe9f2b199fd5d7257491c0dd', mapped: 229 },
  ];
  const gitBlob = (blob: string): Buffer | null => {
    try {
      return execFileSync('git', ['cat-file', 'blob', blob], { cwd: here, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return null;
    }
  };
  for (const { file, blob, mapped } of old) {
    const buf = gitBlob(blob);
    it.skipIf(!buf)(`fails on the old ${file} (git blob ${blob.slice(0, 8)}; skipped when absent)`, () => {
      const { cps } = coverage(buf!);
      expect(cps.size).toBe(mapped);
      expect(missingArrows(cps)).toEqual(['U+2190', 'U+2192', 'U+2197', 'U+21A9']);
    });
  }
});
