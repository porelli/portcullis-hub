import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { BRANDING, checkBranding } from './branding.mjs';

const UI = join(dirname(fileURLToPath(import.meta.url)), '..');
const pub = (app) => join(UI, 'apps', app, 'public');

describe('the logo and favicon set', () => {
  it.each(['hub', 'people'])('apps/%s/public has the 8 files with their pinned sha256', (app) => {
    expect(Object.keys(BRANDING[app]).sort()).toEqual(
      [
        'apple-touch-icon.png',
        'favicon.ico',
        'favicon.svg',
        'icon-192.png',
        'icon-512.png',
        'mark.svg',
        'maskable-512.png',
        'site.webmanifest',
      ].sort()
    );
    expect(checkBranding(pub(app), app)).toEqual([]);
  });

  it.each(['hub', 'people'])("the %s manifest's icons are its own root files", (app) => {
    const m = JSON.parse(readFileSync(join(pub(app), 'site.webmanifest'), 'utf8'));
    expect(m.icons.map((i) => i.src)).toEqual(['/icon-192.png', '/icon-512.png', '/maskable-512.png']);
    for (const i of m.icons) expect(BRANDING[app][i.src.slice(1)]).toBeDefined();
    expect(m.name).toBe(app === 'hub' ? 'Portcullis Hub' : 'Portcullis People');
  });

  it('checkBranding names a missing or changed file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pc-branding-'));
    try {
      for (const name of Object.keys(BRANDING.hub)) copyFileSync(join(pub('hub'), name), join(dir, name));
      expect(checkBranding(dir, 'hub')).toEqual([]);
      writeFileSync(join(dir, 'mark.svg'), '<svg/>');
      rmSync(join(dir, 'favicon.ico'));
      const errors = checkBranding(dir, 'hub');
      expect(errors).toHaveLength(2);
      expect(errors[0]).toBe('hub/favicon.ico is missing');
      expect(errors[1]).toMatch(/^hub\/mark\.svg sha256 [0-9a-f]{64}, want a63ddab1/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
