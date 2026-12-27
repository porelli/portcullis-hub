/**
 * The logo and favicon set of the hub and people exports (Plan 11 Task 4):
 * each file's pinned sha256. The seven images are web/'s copies byte for
 * byte (web/web_test.go TestBrandingCopies pins the same values; mark.svg
 * is concept-1-mark-dark.svg). site.webmanifest is each app's own: web/'s
 * names its icons under /static/, which the exports don't serve, so these
 * name them at the root, and people's names people.<domain>.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const IMAGES = {
  'favicon.svg': '8c07f90ac5371f5742ca1837b45ff450f56674c8773ddbcd0b4b03fa17fd2352',
  'favicon.ico': 'd709cb96a8d612fc471fa02914d674f03972146a1680db98f97f93e46bcea7a1',
  'apple-touch-icon.png': '21b185a5c8c9ea6b234aa73d6d7f334cdb2f6713d4ea9d953f909a040b5d1cc3',
  'icon-192.png': 'becb41dbda1990e14c8fca7cf4540cf2596f2aa489e72b5b94e56e390aa1267c',
  'icon-512.png': 'c846a24046bc57a60ae4db0af83f5c2b0317c646ca4a14b702ef512f977bc709',
  'maskable-512.png': '50372605937f18f310076ac04d818ea39993b07fe270c62e4d73e68f81a93a03',
  'mark.svg': 'a63ddab1ce0eac394cdbc7547f9fcbc9bf6947060601dd5202527222cef97bfa',
};

/** app → file name → sha256 (hex). */
export const BRANDING = {
  hub: { ...IMAGES, 'site.webmanifest': '56f923b1cd2d1f410158c56f20c51c38f7da7ed8883561776358a712d9f32b08' },
  people: { ...IMAGES, 'site.webmanifest': 'f4afea0dfe8a85f819925a7ef39683bd038d5a562492e5f035d687169fef201b' },
};

export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/** The problems of dir's branding set for app (missing files, wrong bytes); [] when it is whole. */
export function checkBranding(dir, app) {
  const errors = [];
  for (const [name, want] of Object.entries(BRANDING[app])) {
    const p = join(dir, name);
    if (!existsSync(p)) {
      errors.push(`${app}/${name} is missing`);
      continue;
    }
    const got = sha256(readFileSync(p));
    if (got !== want) errors.push(`${app}/${name} sha256 ${got}, want ${want}`);
  }
  return errors;
}
