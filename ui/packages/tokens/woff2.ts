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
export const KNOWN_TAGS = [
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
  if (buf.length < HEADER_SIZE) throw new Error('woff2: shorter than its header');
  if (buf.readUInt32BE(8) !== buf.length) throw new Error('woff2: length field != file size');
  const numTables = buf.readUInt16BE(12);
  if (buf.readUInt16BE(14) !== 0) throw new Error('woff2: reserved header field is not 0');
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
  if (at + totalCompressedSize > buf.length) throw new Error('woff2: compressed stream runs past the file');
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

/** bytes [at, at + length) of buf; throws when that runs past buf. */
function slice(buf: Buffer, at: number, length: number, what: string): Buffer {
  if (at < 0 || length < 0 || at + length > buf.length) throw new Error(`woff2: ${what} runs past its table`);
  return buf.subarray(at, at + length);
}

/**
 * The codepoints a cmap maps to a glyph other than .notdef, from its
 * Unicode format 4 (BMP) and format 12 (full range) subtables. Throws on a
 * cmap with neither, and on any malformed subtable: every read is bounded
 * by the subtable's own length.
 */
export function cmapCodepoints(cmap: Buffer): Set<number> {
  const out = new Set<number>();
  const numTables = slice(cmap, 0, 4, 'cmap header').readUInt16BE(2);
  const records = slice(cmap, 4, numTables * 8, 'cmap encoding records');
  let read = 0;
  for (let i = 0; i < numTables; i++) {
    const platform = records.readUInt16BE(i * 8);
    const encoding = records.readUInt16BE(i * 8 + 2);
    const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
    if (!unicode) continue;
    const at = records.readUInt32BE(i * 8 + 4);
    const format = slice(cmap, at, 2, 'cmap subtable').readUInt16BE(0);
    if (format === 4) {
      readFormat4(slice(cmap, at, slice(cmap, at, 4, 'format 4 header').readUInt16BE(2), 'format 4 subtable'), out);
      read++;
    } else if (format === 12) {
      readFormat12(slice(cmap, at, slice(cmap, at, 8, 'format 12 header').readUInt32BE(4), 'format 12 subtable'), out);
      read++;
    }
  }
  if (read === 0) throw new Error('woff2: cmap has no Unicode format 4 or 12 subtable');
  return out;
}

function readFormat4(sub: Buffer, out: Set<number>) {
  const segX2 = slice(sub, 0, 14, 'format 4 header').readUInt16BE(6);
  if (segX2 === 0 || segX2 % 2) throw new Error(`woff2: format 4 segCountX2 ${segX2}`);
  const segs = segX2 / 2;
  const ends = 14;
  const starts = ends + segX2 + 2; // + reservedPad
  const deltas = starts + segX2;
  const rangeOffsets = deltas + segX2;
  slice(sub, 0, rangeOffsets + segX2, 'format 4 segment arrays');
  for (let s = 0; s < segs; s++) {
    const end = sub.readUInt16BE(ends + s * 2);
    const start = sub.readUInt16BE(starts + s * 2);
    if (end < start) throw new Error(`woff2: format 4 segment ${s} ends (${end}) before it starts (${start})`);
    const delta = sub.readInt16BE(deltas + s * 2);
    const roAt = rangeOffsets + s * 2;
    const ro = sub.readUInt16BE(roAt);
    for (let c = start; c <= end && c !== 0xffff; c++) {
      let glyph: number;
      if (ro === 0) glyph = (c + delta) & 0xffff;
      else {
        const g = slice(sub, roAt + ro + (c - start) * 2, 2, 'format 4 glyphIdArray').readUInt16BE(0);
        glyph = g === 0 ? 0 : (g + delta) & 0xffff;
      }
      if (glyph !== 0) out.add(c);
    }
  }
}

function readFormat12(sub: Buffer, out: Set<number>) {
  const groups = slice(sub, 0, 16, 'format 12 header').readUInt32BE(12);
  const list = slice(sub, 16, groups * 12, 'format 12 groups');
  for (let g = 0; g < groups; g++) {
    const start = list.readUInt32BE(g * 12);
    const end = list.readUInt32BE(g * 12 + 4);
    const startGlyph = list.readUInt32BE(g * 12 + 8);
    if (!(start <= end && end <= 0x10ffff)) throw new Error(`woff2: format 12 group ${g} is ${start}-${end}`);
    for (let c = start; c <= end; c++) if (startGlyph + (c - start) !== 0) out.add(c);
  }
}

/** The fvar table's axis tags, in order. Throws on a bad tag or bounds. */
export function fvarAxes(fvar: Buffer): string[] {
  const head = slice(fvar, 0, 16, 'fvar header');
  const axesAt = head.readUInt16BE(4);
  const count = head.readUInt16BE(8);
  const size = head.readUInt16BE(10);
  if (size < 20) throw new Error(`woff2: fvar axisSize ${size} < 20`);
  const axes = slice(fvar, axesAt, count * size, 'fvar axes');
  const tags: string[] = [];
  for (let i = 0; i < count; i++) {
    const tag = axes.toString('latin1', i * size, i * size + 4);
    // OpenType Tag: 4 printable ASCII bytes, spaces only at the end.
    if (!/^[!-~]+ *$/.test(tag)) throw new Error(`woff2: fvar axis ${i} has a bad tag ${JSON.stringify(tag)}`);
    tags.push(tag);
  }
  return tags;
}
