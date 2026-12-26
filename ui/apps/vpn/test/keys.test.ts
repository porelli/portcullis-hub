import { describe, it, expect, vi, afterEach } from 'vitest';
import { makeKeyPair, NoX25519Error } from '../lib/keys';

const b64 = (a: Uint8Array) => btoa(String.fromCharCode(...a));

afterEach(() => vi.restoreAllMocks());

describe('makeKeyPair', () => {
  it('X25519 raw public and the PKCS#8 tail, intermediates zeroed', async () => {
    const raw = new Uint8Array(32).map((_, i) => i + 1);
    // A PKCS#8 X25519 export: a 16-byte prefix, then the 32-byte private key.
    const pk8 = new Uint8Array(48).map((_, i) => (i < 16 ? 0x30 : 200 + (i - 16)));
    const wantPub = b64(raw);
    const wantPriv = b64(pk8.slice(16));
    const exported: Uint8Array[] = [];
    const subtle = crypto.subtle;
    vi.spyOn(subtle, 'generateKey').mockResolvedValue({
      publicKey: { type: 'public' },
      privateKey: { type: 'private' },
    } as unknown as CryptoKeyPair);
    vi.spyOn(subtle, 'exportKey').mockImplementation((async (format: string) => {
      const src = format === 'raw' ? raw : pk8;
      const buf = new ArrayBuffer(src.length);
      new Uint8Array(buf).set(src);
      exported.push(new Uint8Array(buf));
      return buf;
    }) as unknown as typeof subtle.exportKey);

    const kp = await makeKeyPair();
    expect(kp).toEqual({ publicKey: wantPub, privateKey: wantPriv });
    expect(subtle.generateKey).toHaveBeenCalledWith({ name: 'X25519' }, true, ['deriveBits']);
    // The export buffers the key was read from are all zeros afterwards.
    expect(exported).toHaveLength(2);
    for (const a of exported) expect([...a].every((b) => b === 0)).toBe(true);
  });

  it('a browser without X25519: NoX25519Error with the browser’s message', async () => {
    vi.spyOn(crypto.subtle, 'generateKey').mockRejectedValue(
      new DOMException('Unrecognized name.', 'NotSupportedError')
    );
    const err = await makeKeyPair().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NoX25519Error);
    expect((err as Error).message).toBe('Unrecognized name.');
  });

  it('a real key pair where the engine has X25519: 32 bytes each', async () => {
    let ok = true;
    try {
      await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits']);
    } catch {
      ok = false;
    }
    if (!ok) return;
    const kp = await makeKeyPair();
    expect(atob(kp.publicKey)).toHaveLength(32);
    expect(atob(kp.privateKey)).toHaveLength(32);
  });
});
