import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tokens } from './tokens.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
// The CSS is built from tokens.ts right here, into a temp dir (build.mjs
// --out), so the test needs no prior `npm run build` (a fresh
// `npm ci --ignore-scripts && npm test` passes) and never checks a stale
// dist/shared.
let distDir = '';

describe('Generated CSS structure', () => {
  let tokensCSS: string;
  let baseCSS: string;

  beforeAll(() => {
    distDir = mkdtempSync(join(tmpdir(), 'pc-tokens-'));
    execFileSync(process.execPath, [join(__dirname, 'build.mjs'), '--out', distDir], { stdio: 'pipe' });
    const tokensPath = join(distDir, 'portcullis-tokens.css');
    const basePath = join(distDir, 'portcullis-base.css');

    tokensCSS = readFileSync(tokensPath, 'utf-8');
    baseCSS = readFileSync(basePath, 'utf-8');
  });

  afterAll(() => {
    if (distDir) rmSync(distDir, { recursive: true, force: true });
  });

  describe('prefers-color-scheme support', () => {
    it('has :root with dark tokens (default)', () => {
      // Check for :root { ... } with dark bg
      const rootMatch = tokensCSS.match(/:root\s*\{([^}]+)\}/);
      expect(rootMatch).toBeTruthy();

      const rootBlock = rootMatch![1];
      expect(rootBlock).toContain('color-scheme: dark');
      expect(rootBlock).toContain(`--pc-bg: ${tokens.colors.dark.bg}`);
      expect(rootBlock).toContain(`--pc-text: ${tokens.colors.dark.text}`);
      expect(rootBlock).toContain(`--pc-accent: ${tokens.colors.dark.accent}`);
    });

    it('has @media (prefers-color-scheme: light) with :root:not([data-theme])', () => {
      // Check for the media query and selector
      const mediaMatch = tokensCSS.match(
        /@media\s*\(prefers-color-scheme:\s*light\)\s*\{[^}]*:root:not\(\[data-theme\]\)\s*\{([^}]+)\}/s
      );
      expect(mediaMatch).toBeTruthy();

      const mediaBlock = mediaMatch![1];
      expect(mediaBlock).toContain('color-scheme: light');
      expect(mediaBlock).toContain(`--pc-bg: ${tokens.colors.light.bg}`);
      expect(mediaBlock).toContain(`--pc-text: ${tokens.colors.light.text}`);
      expect(mediaBlock).toContain(`--pc-accent: ${tokens.colors.light.accent}`);
    });

    it('media block has all light theme tokens', () => {
      const mediaMatch = tokensCSS.match(
        /@media\s*\(prefers-color-scheme:\s*light\)\s*\{[^}]*:root:not\(\[data-theme\]\)\s*\{([^}]+)\}/s
      );
      expect(mediaMatch).toBeTruthy();

      const mediaBlock = mediaMatch![1];
      const light = tokens.colors.light;

      // Check all color tokens
      expect(mediaBlock).toContain(`--pc-bg: ${light.bg}`);
      expect(mediaBlock).toContain(`--pc-surface: ${light.surface}`);
      expect(mediaBlock).toContain(`--pc-surface-2: ${light.surface2}`);
      expect(mediaBlock).toContain(`--pc-border: ${light.border}`);
      expect(mediaBlock).toContain(`--pc-text: ${light.text}`);
      expect(mediaBlock).toContain(`--pc-text-muted: ${light.textMuted}`);
      expect(mediaBlock).toContain(`--pc-accent: ${light.accent}`);
      expect(mediaBlock).toContain(`--pc-accent-fg: ${light.accentFg}`);
      expect(mediaBlock).toContain(`--pc-info: ${light.info}`);
      expect(mediaBlock).toContain(`--pc-info-fg: ${light.infoFg}`);
      expect(mediaBlock).toContain(`--pc-warn: ${light.warn}`);
      expect(mediaBlock).toContain(`--pc-warn-fg: ${light.warnFg}`);
      expect(mediaBlock).toContain(`--pc-warn-text: ${light.warnText}`);
      expect(mediaBlock).toContain(`--pc-danger: ${light.danger}`);
      expect(mediaBlock).toContain(`--pc-danger-fg: ${light.dangerFg}`);
      expect(mediaBlock).toContain(`--pc-danger-text: ${light.dangerText}`);
      expect(mediaBlock).toContain(`--pc-success: ${light.success}`);
      expect(mediaBlock).toContain(`--pc-success-fg: ${light.successFg}`);
      expect(mediaBlock).toContain(`--pc-focus: ${light.focus}`);

      // Check non-color tokens too
      expect(mediaBlock).toContain(`--pc-radius: ${tokens.radius}`);
      expect(mediaBlock).toContain(`--pc-touch: ${tokens.touch}`);
    });

    it('has :root[data-theme=dark] with dark tokens', () => {
      const darkMatch = tokensCSS.match(/:root\[data-theme=dark\]\s*\{([^}]+)\}/);
      expect(darkMatch).toBeTruthy();

      const darkBlock = darkMatch![1];
      expect(darkBlock).toContain('color-scheme: dark');
      expect(darkBlock).toContain(`--pc-bg: ${tokens.colors.dark.bg}`);
      expect(darkBlock).toContain(`--pc-text: ${tokens.colors.dark.text}`);
    });

    it('has :root[data-theme=light] with light tokens', () => {
      const lightMatch = tokensCSS.match(/:root\[data-theme=light\]\s*\{([^}]+)\}/);
      expect(lightMatch).toBeTruthy();

      const lightBlock = lightMatch![1];
      expect(lightBlock).toContain('color-scheme: light');
      expect(lightBlock).toContain(`--pc-bg: ${tokens.colors.light.bg}`);
      expect(lightBlock).toContain(`--pc-text: ${tokens.colors.light.text}`);
    });
  });

  describe('logo arch colour', () => {
    // Every theme block sets --pc-mark-arch from markArch and --arch from
    // it (one source of truth); the class rule paints --arch.
    it('sets --arch from markArch in each theme block', () => {
      const blocks = [
        [/:root\s*\{([^}]+)\}/, tokens.colors.dark.markArch],
        [/:root:not\(\[data-theme\]\)\s*\{([^}]+)\}/, tokens.colors.light.markArch],
        [/:root\[data-theme=dark\]\s*\{([^}]+)\}/, tokens.colors.dark.markArch],
        [/:root\[data-theme=light\]\s*\{([^}]+)\}/, tokens.colors.light.markArch],
      ] as const;
      for (const [re, arch] of blocks) {
        const block = tokensCSS.match(re);
        expect(block).toBeTruthy();
        expect(block![1]).toContain(`--pc-mark-arch: ${arch};`);
        expect(block![1]).toContain('--arch: var(--pc-mark-arch);');
      }
      expect(tokens.colors.dark.markArch).toBe('#e8edf5');
      expect(tokens.colors.light.markArch).toBe('#171717');
    });

    it('has the .pc-mark-arch class rule with fill: var(--arch)', () => {
      const rule = tokensCSS.match(/\.pc-mark-arch\s*\{([^}]+)\}/);
      expect(rule).toBeTruthy();
      expect(rule![1].trim()).toBe('fill: var(--arch);');
    });
  });

  describe('touch target min-height', () => {
    it('.pc-btn has min-height: var(--pc-touch)', () => {
      // Match .pc-btn { ... }
      const btnMatch = baseCSS.match(/\.pc-btn\s*\{([^}]+)\}/);
      expect(btnMatch).toBeTruthy();

      const btnBlock = btnMatch![1];
      expect(btnBlock).toContain('min-height: var(--pc-touch)');
    });

    it('.pc-field inputs have min-height: var(--pc-touch)', () => {
      // Match .pc-field input, .pc-field select, .pc-field textarea { ... }
      const fieldMatch = baseCSS.match(
        /\.pc-field\s+input,\s*\.pc-field\s+select,\s*\.pc-field\s+textarea\s*\{([^}]+)\}/
      );
      expect(fieldMatch).toBeTruthy();

      const fieldBlock = fieldMatch![1];
      expect(fieldBlock).toContain('min-height: var(--pc-touch)');
    });
  });

  describe('info and success text tokens', () => {
    it('dark theme has --pc-info-text: #93c5fd', () => {
      const rootMatch = tokensCSS.match(/:root\s*\{([^}]+)\}/);
      expect(rootMatch).toBeTruthy();
      expect(rootMatch![1]).toContain('--pc-info-text: #93c5fd');
    });

    it('light theme has --pc-info-text: #1e40af', () => {
      const lightMatch = tokensCSS.match(
        /@media\s*\(prefers-color-scheme:\s*light\)\s*\{[^}]*:root:not\(\[data-theme\]\)\s*\{([^}]+)\}/s
      );
      expect(lightMatch).toBeTruthy();
      expect(lightMatch![1]).toContain('--pc-info-text: #1e40af');
    });

    it('dark theme has --pc-success-text: #34d399', () => {
      const rootMatch = tokensCSS.match(/:root\s*\{([^}]+)\}/);
      expect(rootMatch).toBeTruthy();
      expect(rootMatch![1]).toContain('--pc-success-text: #34d399');
    });

    it('light theme has --pc-success-text: #047857', () => {
      const lightMatch = tokensCSS.match(
        /@media\s*\(prefers-color-scheme:\s*light\)\s*\{[^}]*:root:not\(\[data-theme\]\)\s*\{([^}]+)\}/s
      );
      expect(lightMatch).toBeTruthy();
      expect(lightMatch![1]).toContain('--pc-success-text: #047857');
    });
  });

  describe('arrow unicode-range (the Arrows block)', () => {
    // The arrows the UI prints: ← ↑ → ↓ ↗ ↩ (the fonts carry U+2190-21FF).
    const arrows = [0x2190, 0x2191, 0x2192, 0x2193, 0x2197, 0x21a9];

    // True when a unicode-range value (U+XXXX or U+XXXX-YYYY items) covers cp.
    function covers(range: string, cp: number): boolean {
      return range.split(',').some((item) => {
        const m = item.trim().match(/^U\+([0-9A-F]+)(?:-([0-9A-F]+))?$/i);
        if (!m) return false;
        const lo = parseInt(m[1], 16);
        const hi = m[2] ? parseInt(m[2], 16) : lo;
        return cp >= lo && cp <= hi;
      });
    }

    function uncovered(css: string): string[] {
      const out: string[] = [];
      for (const match of css.matchAll(/@font-face\s*\{([^}]+)\}/g)) {
        const range = match[1].match(/unicode-range:\s*([^;]+);/);
        expect(range).toBeTruthy();
        for (const cp of arrows) if (!covers(range![1], cp)) out.push(cp.toString(16));
      }
      return out;
    }

    it('every @font-face unicode-range in portcullis-base.css covers the arrows', () => {
      expect([...baseCSS.matchAll(/@font-face/g)].length).toBeGreaterThan(0);
      expect(uncovered(baseCSS)).toEqual([]);
    });

    it('every @font-face unicode-range in theme.css covers the arrows', () => {
      // theme.css has no @font-face today; any it gains must cover them.
      const themeCSS = readFileSync(join(distDir, 'theme.css'), 'utf-8');
      expect(uncovered(themeCSS)).toEqual([]);
    });
  });
});
