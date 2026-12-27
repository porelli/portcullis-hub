/**
 * Blob URLs for the shown-once tests (jsdom has none): createObjectURL
 * hands out blob:1, blob:2, …; revokeObjectURL records; every byte array
 * given to a Blob is kept by reference, so a test can see it zeroed.
 * A capture listener stops the download's navigation (jsdom can't).
 */
import { vi } from 'vitest';

export function stubBlobURLs() {
  const urls: string[] = [];
  const revoked: string[] = [];
  const blobs: Blob[] = [];
  const parts: Uint8Array[] = [];
  const RealBlob = globalThis.Blob;
  class KeepBlob extends RealBlob {
    constructor(p?: BlobPart[], o?: BlobPropertyBag) {
      super(p, o);
      for (const x of p || []) if (x instanceof Uint8Array) parts.push(x);
    }
  }
  vi.stubGlobal('Blob', KeepBlob);
  for (const k of ['createObjectURL', 'revokeObjectURL'] as const) {
    if (typeof URL[k] !== 'function') {
      Object.defineProperty(URL, k, { value: () => '', configurable: true, writable: true });
    }
  }
  const create = vi.spyOn(URL, 'createObjectURL').mockImplementation((b: Blob | MediaSource) => {
    blobs.push(b as Blob);
    const u = `blob:${urls.length + 1}`;
    urls.push(u);
    return u;
  });
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u: string) => void revoked.push(u));
  const noNav = (e: MouseEvent) => {
    if ((e.target as Element | null)?.closest?.('a[download]')) e.preventDefault();
  };
  document.addEventListener('click', noNav, true);
  const restore = () => document.removeEventListener('click', noNav, true);
  return { urls, revoked, blobs, parts, create, revoke, restore };
}
