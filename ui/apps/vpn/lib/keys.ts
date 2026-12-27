/**
 * The device's WireGuard key pair, made in this browser (WebCrypto X25519),
 * in WireGuard's form: the raw public key, and the private key as the last
 * 32 bytes of its PKCS#8 export, both base64 (the old vpn.js keyPair).
 *
 * The private key leaves this module only as the returned string; every
 * intermediate byte array is zero-filled before the function returns.
 */

export type KeyPair = { publicKey: string; privateKey: string };

/** generateKey / exportKey threw: the browser can't make X25519 keys. The message is the browser's. */
export class NoX25519Error extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NoX25519Error';
  }
}

function b64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export async function makeKeyPair(): Promise<KeyPair> {
  let pub: Uint8Array | null = null;
  let pk8: Uint8Array | null = null;
  let priv: Uint8Array | null = null;
  try {
    const kp = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
    pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
    pk8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', kp.privateKey));
    if (pub.length !== 32 || pk8.length < 32) throw new Error('unexpected key length');
    priv = pk8.slice(pk8.length - 32);
    return { publicKey: b64(pub), privateKey: b64(priv) };
  } catch (err) {
    // A DOMException isn't always an Error (jsdom): read its message either way.
    const message = (err as { message?: unknown } | null)?.message;
    throw new NoX25519Error(typeof message === 'string' ? message : String(err));
  } finally {
    pub?.fill(0);
    pk8?.fill(0);
    priv?.fill(0);
  }
}
