/**
 * The part of Add and Renew after the fresh sign-in's proof: make the key
 * pair in this browser, post only its public half (the caller's post), and
 * hand the private key to the config panel (show) and nowhere else. On any
 * failure the key pair is dropped and the thrown Error's message is the
 * text to show.
 */
import type { VPNDeviceConfig } from '@portcullis/api';
import { makeKeyPair, type KeyPair } from '../lib/keys';

/** The old vpn.js line for a browser without X25519, with the mockup's advice. */
export function x25519Text(message: string): string {
  const m = message.trim().replace(/\.+$/, '');
  return `This browser can't make WireGuard keys (X25519): ${m}. Try a current Chrome, Firefox or Safari.`;
}

export type ShowConfig = (name: string, cfg: VPNDeviceConfig, privateKey: string) => void;

export async function withNewKey(
  name: string,
  post: (publicKey: string) => Promise<VPNDeviceConfig>,
  show: ShowConfig
): Promise<void> {
  let keys: KeyPair | null;
  try {
    keys = await makeKeyPair();
  } catch (err) {
    throw new Error(x25519Text(err instanceof Error ? err.message : String(err)));
  }
  try {
    const cfg = await post(keys.publicKey);
    show(name, cfg, keys.privateKey);
  } finally {
    keys.privateKey = '';
    keys = null;
  }
}
