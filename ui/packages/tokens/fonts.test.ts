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
import { KNOWN_TAGS, cmapCodepoints, fvarAxes, readWoff2, table } from './woff2';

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

// Synthetic fonts (W3C WOFF2 §4-5): tables, untransformed, in one stream.
const u16 = (...v: number[]) => Buffer.concat(v.map((x) => { const b = Buffer.alloc(2); b.writeUInt16BE(x & 0xffff); return b; }));
const u32 = (...v: number[]) => Buffer.concat(v.map((x) => { const b = Buffer.alloc(4); b.writeUInt32BE(x >>> 0); return b; }));

/** §4.2 UIntBase128. */
function base128(n: number): Buffer {
  const out = [n & 0x7f];
  for (n >>>= 7; n > 0; n >>>= 7) out.unshift((n & 0x7f) | 0x80);
  return Buffer.from(out);
}

function woff2(tables: { tag: string; data: Buffer }[], opts: { compressedSize?: (n: number) => number } = {}): Buffer {
  const dir = Buffer.concat(
    tables.map(({ tag, data }) => Buffer.concat([Buffer.from([KNOWN_TAGS.indexOf(tag)]), base128(data.length)]))
  );
  const compressed = brotliCompressSync(Buffer.concat(tables.map((t) => t.data)));
  const header = Buffer.alloc(48);
  header.write('wOF2', 0, 'latin1');
  header.writeUInt32BE(0x00010000, 4);
  header.writeUInt32BE(48 + dir.length + compressed.length, 8);
  header.writeUInt16BE(tables.length, 12);
  header.writeUInt32BE(opts.compressedSize?.(compressed.length) ?? compressed.length, 20);
  return Buffer.concat([header, dir, compressed]);
}

/** A cmap with one encoding record per subtable. */
function cmap(...subs: { platform: number; encoding: number; data: Buffer }[]): Buffer {
  let at = 4 + subs.length * 8;
  const records = subs.map((t) => { const r = Buffer.concat([u16(t.platform, t.encoding), u32(at)]); at += t.data.length; return r; });
  return Buffer.concat([u16(0, subs.length), ...records, ...subs.map((t) => t.data)]);
}

/** Format 4 with one segment per [start, end] pair (codepoint c -> glyph c, mod 2^16), plus the 0xFFFF one. */
function format4(segments: [number, number][], length?: number): Buffer {
  const segs = [...segments, [0xffff, 0xffff] as [number, number]];
  const n = segs.length;
  const body = Buffer.concat([
    u16(...segs.map(([, e]) => e)), u16(0), u16(...segs.map(([st]) => st)),
    u16(...segs.map(([st]) => (st === 0xffff ? 1 : 0))), u16(...segs.map(() => 0)),
  ]);
  return Buffer.concat([u16(4, length ?? 14 + body.length, 0, n * 2, 0, 0, 0), body]);
}

/** Format 12 with [start, end, startGlyph] groups. */
function format12(groups: [number, number, number][]): Buffer {
  return Buffer.concat([u16(12, 0), u32(16 + groups.length * 12, 0, groups.length), ...groups.map((g) => u32(...g))]);
}

/** An fvar with the given 4-byte axis tags (20-byte axis records). */
function fvar(tags: string[], axisCount = tags.length): Buffer {
  const axes = tags.map((t) => Buffer.concat([Buffer.from(t, 'latin1'), u32(100 << 16, 400 << 16, 900 << 16), u16(0, 256)]));
  return Buffer.concat([u16(1, 0, 16, 2, axisCount, 20, 0, 0), ...axes]);
}

const bmp = (data: Buffer) => ({ platform: 3, encoding: 1, data });
const cpsOf = (font: Buffer) => [...cmapCodepoints(table(readWoff2(font), 'cmap'))].sort((x, y) => x - y);

describe('the cmap check', () => {
  it('reports the arrows a font lacks (format 4)', () => {
    const font = woff2([{ tag: 'cmap', data: cmap(bmp(format4([[0x41, 0x41], [0x2191, 0x2191], [0x2193, 0x2193]]))) }]);
    expect(cpsOf(font)).toEqual([0x41, 0x2191, 0x2193]);
    expect(missingArrows(new Set(cpsOf(font)))).toEqual(['U+2190', 'U+2192', 'U+2197', 'U+21A9']);
  });

  it('reads a format 12 subtable', () => {
    const sub = { platform: 3, encoding: 10, data: format12([[0x2190, 0x2193, 5], [0x1f600, 0x1f600, 9]]) };
    expect(cpsOf(woff2([{ tag: 'cmap', data: cmap(sub) }]))).toEqual([0x2190, 0x2191, 0x2192, 0x2193, 0x1f600]);
  });

  it('reads the fvar axis tags', () => {
    expect(fvarAxes(table(readWoff2(woff2([{ tag: 'fvar', data: fvar(['wght', 'opsz']) }])), 'fvar'))).toEqual(['wght', 'opsz']);
  });

  describe('fails loudly on malformed input', () => {
    const throwsOn = (tables: { tag: string; data: Buffer }[], message: RegExp, read: 'cmap' | 'fvar' = 'cmap') =>
      expect(() => {
        const t = table(readWoff2(woff2(tables)), read);
        return read === 'cmap' ? cmapCodepoints(t) : fvarAxes(t);
      }).toThrow(message);

    it('a cmap with no Unicode format 4 or 12 subtable', () => {
      // A Macintosh Roman (1, 0) record only: nothing a browser would use here.
      throwsOn([{ tag: 'cmap', data: cmap({ platform: 1, encoding: 0, data: format4([[0x41, 0x41]]) }) }], /no Unicode format 4 or 12/);
    });

    it('a subtable whose length runs past the cmap', () => {
      throwsOn([{ tag: 'cmap', data: cmap(bmp(format4([[0x41, 0x41]], 0x4000))) }], /format 4 subtable runs past/);
    });

    it('a subtable read past its own length', () => {
      // length says 14 (header only): the segment arrays lie outside it.
      throwsOn([{ tag: 'cmap', data: cmap(bmp(format4([[0x41, 0x41]], 14))) }], /format 4 segment arrays runs past/);
    });

    it('a format 4 segment that ends before it starts', () => {
      throwsOn([{ tag: 'cmap', data: cmap(bmp(format4([[0x50, 0x41]]))) }], /segment 0 ends \(65\) before it starts \(80\)/);
    });

    it('a format 12 group past U+10FFFF (no 4e9-step loop)', () => {
      const sub = { platform: 3, encoding: 10, data: format12([[0x41, 0xffffffff, 1]]) };
      throwsOn([{ tag: 'cmap', data: cmap(sub) }], /format 12 group 0 is 65-4294967295/);
    });

    it('a format 12 group that ends before it starts', () => {
      const sub = { platform: 3, encoding: 10, data: format12([[0x42, 0x41, 1]]) };
      throwsOn([{ tag: 'cmap', data: cmap(sub) }], /format 12 group 0 is 66-65/);
    });

    it('an fvar axis with a bad tag', () => {
      throwsOn([{ tag: 'fvar', data: fvar(['w\u0000ht']) }], /fvar axis 0 has a bad tag/, 'fvar');
    });

    it('an fvar whose axes run past the table', () => {
      throwsOn([{ tag: 'fvar', data: fvar(['wght'], 3) }], /fvar axes runs past/, 'fvar');
    });

    it('a compressed stream that runs past the file', () => {
      const font = woff2([{ tag: 'cmap', data: cmap(bmp(format4([[0x41, 0x41]]))) }], { compressedSize: (n) => n + 1 });
      expect(() => readWoff2(font)).toThrow(/compressed stream runs past the file/);
    });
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
