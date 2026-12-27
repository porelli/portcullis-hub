/**
 * The only request bodies the VPN page sends (TestVPNPageNeverPostsPrivateKey's
 * body rule): the name, the public key and the fresh sign-in proof. No
 * private key has a parameter here.
 */
import type { VPNAddBody, VPNRenewBody } from '@portcullis/api';
import type { FreshAuthProof } from '@portcullis/ui/vpn';

export const NAME_PROBLEM = 'Name the device (1–64 characters).';

export function addBody(name: string, publicKey: string, p: FreshAuthProof): VPNAddBody {
  return { name, public_key: publicKey, code: p.code, code_verifier: p.code_verifier, nonce: p.nonce };
}

export function renewBody(publicKey: string, p: FreshAuthProof): VPNRenewBody {
  return { public_key: publicKey, code: p.code, code_verifier: p.code_verifier, nonce: p.nonce };
}

/** '' when the trimmed name is 1–64 characters (code points), else the message. */
export function nameProblem(name: string): '' | typeof NAME_PROBLEM {
  const n = [...name.trim()].length;
  return n >= 1 && n <= 64 ? '' : NAME_PROBLEM;
}
