import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { qrMatrix } from '../lib/qr';

const VENDOR = join(__dirname, '..', 'vendor', 'qrcode-generator.js');
const OLD = join(__dirname, '..', '..', '..', '..', 'web', 'vendor', 'qrcode.js');
const SHA = '79ec86f82856005b1c887905cfccfcfbec3821ca61c7fd5a952faa5f778f791c';
const HEADER_LINES = 5;

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const body = (s: string) => s.split('\n').slice(HEADER_LINES).join('\n');

describe('the vendored QR encoder', () => {
  it('the vendored encoder, pinned', () => {
    const file = readFileSync(VENDOR, 'utf8');
    const head = file.split('\n').slice(0, HEADER_LINES).join('\n');
    expect(head).toContain('qrcode-generator 2.0.4');
    expect(head).toContain('sha256 ' + SHA);
    // The body below the header is npm qrcode-generator@2.0.4's dist/qrcode.js.
    expect(sha256(body(file))).toBe(SHA);
    // And the whole file is the old UI's, byte for byte (loaded through its
    // UMD CommonJS branch: no line is appended).
    expect(file).toBe(readFileSync(OLD, 'utf8'));
  });

  it('qrMatrix: a square with the three finder patterns dark', () => {
    const m = qrMatrix('[Interface]');
    const n = m.length;
    // Version 1 (21 modules) holds 11 bytes at level M.
    expect(n).toBe(21);
    for (const row of m) expect(row).toHaveLength(n);
    // Each finder: a dark 7×7 ring around a light ring around a dark 3×3 core.
    const finder = (r0: number, c0: number) => {
      for (let r = 0; r < 7; r++)
        for (let c = 0; c < 7; c++) {
          const ring = r === 0 || r === 6 || c === 0 || c === 6;
          const core = r >= 2 && r <= 4 && c >= 2 && c <= 4;
          expect(m[r0 + r]?.[c0 + c]).toBe(ring || core);
        }
    };
    finder(0, 0);
    finder(0, n - 7);
    finder(n - 7, 0);
  });

  it('a real configuration fits and is deterministic', () => {
    const text =
      '[Interface]\nPrivateKey = ' +
      'A'.repeat(43) +
      '=\nAddress = 10.213.0.5/32\nDNS = 10.213.0.1\nMTU = 1280\n\n[Peer]\nPublicKey = ' +
      'B'.repeat(43) +
      '=\nAllowedIPs = 10.213.0.1/32\nEndpoint = portcullis.example.com:51820\nPersistentKeepalive = 25\n';
    const a = qrMatrix(text);
    expect(a.length).toBeGreaterThan(21);
    expect(qrMatrix(text)).toEqual(a);
  });
});
