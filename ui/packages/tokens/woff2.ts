/**
 * A small WOFF2 reader for the font tests (no dependency): it unpacks the
 * tables WOFF2 stores untransformed and reads a cmap's codepoints and an
 * fvar's axis tags. Spec: W3C WOFF File Format 2.0,
 * https://www.w3.org/TR/WOFF2/ (§4 header and table directory, §5 the
 * compressed data stream); OpenType cmap and fvar from the OpenType spec.
 */
import { brotliDecompressSync } from 'node:zlib';

// §4.1: the 63 known table tags, indexed by the flags byte's bits 0-5
// (63 = an arbitrary tag follows as a uint32).
const KNOWN_TAGS = [
  'cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm',
  'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern',
  'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC',
  'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar',
  'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar', 'gvar', 'hsty',
  'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat',
  'Gloc', 'Feat', 'Sill',
];

const HEADER_SIZE = 48; // §4: the WOFF2Header

export interface Woff2Table {
  /** The table's bytes; set only for an untransformed table. */
  data?: Buffer;
  transformed: boolean;
}

/** §4.2 UIntBase128: 1-5 bytes, 7 bits each, high bit = more follow. */
function readBase128(buf: Buffer, at: number): [value: number, next: number] {
  let value = 0;
  for (let i = 0; i < 5; i++) {
    const byte = buf.readUInt8(at + i);
    if (i === 0 && byte === 0x80) throw new Error('woff2: UIntBase128 with a leading zero');
    if (value & 0xfe000000) throw new Error('woff2: UIntBase128 overflows 32 bits');
    value = (value << 7) | (byte & 0x7f);
    if (!(byte & 0x80)) return [value >>> 0, at + i + 1];
  }
  throw new Error('woff2: UIntBase128 longer than 5 bytes');
}

/** Every table of a single-font WOFF2, by tag. */
export function readWoff2(buf: Buffer): Map<string, Woff2Table> {
  // §4 WOFF2Header
  if (buf.toString('latin1', 0, 4) !== 'wOF2') throw new Error('woff2: bad signature');
  if (buf.toString('latin1', 4, 8) === 'ttcf') throw new Error('woff2: collections are not read');
  if (buf.readUInt32BE(8) !== buf.length) throw new Error('woff2: length field != file size');
  const numTables = buf.readUInt16BE(12);
  const totalCompressedSize = buf.readUInt32BE(20);

  // §4.2 TableDirectoryEntry: flags, [tag], origLength, [transformLength]
  const entries: { tag: string; length: number; transformed: boolean }[] = [];
  let at = HEADER_SIZE;
  for (let i = 0; i < numTables; i++) {
    const flags = buf.readUInt8(at++);
    let tag = KNOWN_TAGS[flags & 0x3f];
    if ((flags & 0x3f) === 63) {
      tag = buf.toString('latin1', at, at + 4);
      at += 4;
    }
    if (tag === undefined) throw new Error(`woff2: unknown tag index ${flags & 0x3f}`);
    const version = flags >> 6;
    // §4.2: glyf/loca are transformed at version 0 (null transform = 3),
    // every other table at any version but 0.
    const transformed = tag === 'glyf' || tag === 'loca' ? version !== 3 : version !== 0;
    let origLength: number;
    [origLength, at] = readBase128(buf, at);
    let length = origLength;
    if (transformed) [length, at] = readBase128(buf, at);
    entries.push({ tag, length, transformed });
  }

  // §5: one Brotli stream, the tables back to back in directory order
  // (no padding between them).
  const stream = brotliDecompressSync(buf.subarray(at, at + totalCompressedSize));
  const tables = new Map<string, Woff2Table>();
  let offset = 0;
  for (const e of entries) {
    const data = stream.subarray(offset, offset + e.length);
    if (data.length !== e.length) throw new Error(`woff2: ${e.tag} runs past the stream`);
    tables.set(e.tag, e.transformed ? { transformed: true } : { data, transformed: false });
    offset += e.length;
  }
  if (offset !== stream.length) throw new Error('woff2: stream length != sum of table lengths');
  return tables;
}

/** An untransformed table's bytes (cmap and fvar never are, §5.1). */
export function table(tables: Map<string, Woff2Table>, tag: string): Buffer {
  const t = tables.get(tag);
  if (!t?.data) throw new Error(`woff2: no untransformed ${tag} table`);
  return t.data;
}

/**
 * The codepoints a cmap maps to a glyph other than .notdef, from its
 * Unicode format 4 (BMP) and format 12 (full range) subtables.
 */
export function cmapCodepoints(cmap: Buffer): Set<number> {
  const out = new Set<number>();
  const numTables = cmap.readUInt16BE(2);
  for (let i = 0; i < numTables; i++) {
    const rec = 4 + i * 8;
    const platform = cmap.readUInt16BE(rec);
    const encoding = cmap.readUInt16BE(rec + 2);
    const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
    if (!unicode) continue;
    const sub = cmap.readUInt32BE(rec + 4);
    const format = cmap.readUInt16BE(sub);
    if (format === 4) readFormat4(cmap, sub, out);
    else if (format === 12) readFormat12(cmap, sub, out);
  }
  return out;
}

function readFormat4(cmap: Buffer, sub: number, out: Set<number>) {
  const segs = cmap.readUInt16BE(sub + 6) / 2;
  const ends = sub + 14;
  const starts = ends + segs * 2 + 2; // + reservedPad
  const deltas = starts + segs * 2;
  const rangeOffsets = deltas + segs * 2;
  for (let s = 0; s < segs; s++) {
    const end = cmap.readUInt16BE(ends + s * 2);
    const start = cmap.readUInt16BE(starts + s * 2);
    const delta = cmap.readInt16BE(deltas + s * 2);
    const roAt = rangeOffsets + s * 2;
    const ro = cmap.readUInt16BE(roAt);
    for (let c = start; c <= end && c !== 0xffff; c++) {
      let glyph: number;
      if (ro === 0) glyph = (c + delta) & 0xffff;
      else {
        const g = cmap.readUInt16BE(roAt + ro + (c - start) * 2);
        glyph = g === 0 ? 0 : (g + delta) & 0xffff;
      }
      if (glyph !== 0) out.add(c);
    }
  }
}

function readFormat12(cmap: Buffer, sub: number, out: Set<number>) {
  const groups = cmap.readUInt32BE(sub + 12);
  for (let g = 0; g < groups; g++) {
    const at = sub + 16 + g * 12;
    const start = cmap.readUInt32BE(at);
    const end = cmap.readUInt32BE(at + 4);
    const startGlyph = cmap.readUInt32BE(at + 8);
    for (let c = start; c <= end; c++) if (startGlyph + (c - start) !== 0) out.add(c);
  }
}

/** The fvar table's axis tags, in order. */
export function fvarAxes(fvar: Buffer): string[] {
  const axesAt = fvar.readUInt16BE(4);
  const count = fvar.readUInt16BE(8);
  const size = fvar.readUInt16BE(10);
  const tags: string[] = [];
  for (let i = 0; i < count; i++) tags.push(fvar.toString('latin1', axesAt + i * size, axesAt + i * size + 4));
  return tags;
}
