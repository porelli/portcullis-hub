import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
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

  describe('portcullis-base.css (the server pages)', () => {
    // Flat rules ({selector, body}) of a CSS text: at-rule preludes never
    // match (their "{" is followed by a nested rule, not a "}").
    function rules(css: string): { sel: string; body: string }[] {
      const flat = css.replace(/\/\*[\s\S]*?\*\//g, '');
      return [...flat.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
        sel: m[1].trim(),
        body: m[2],
      }));
    }

    // The bodies of every @media block whose condition is `cond`.
    function media(css: string, cond: string): string {
      const out: string[] = [];
      const flat = css.replace(/\/\*[\s\S]*?\*\//g, '');
      for (const m of flat.matchAll(/@media\s*([^{]+?)\s*\{/g)) {
        if (m[1].replace(/\s+/g, ' ') !== cond) continue;
        let depth = 1;
        let i = m.index! + m[0].length;
        const start = i;
        for (; i < flat.length && depth > 0; i++) {
          if (flat[i] === '{') depth++;
          else if (flat[i] === '}') depth--;
        }
        out.push(flat.slice(start, i - 1));
      }
      return out.join('\n');
    }

    // css with every @media block cut out.
    function outsideMedia(css: string): string {
      const flat = css.replace(/\/\*[\s\S]*?\*\//g, '');
      let out = '';
      let i = 0;
      for (const m of flat.matchAll(/@media\s*[^{]+\{/g)) {
        if (m.index! < i) continue;
        out += flat.slice(i, m.index);
        let depth = 1;
        let j = m.index! + m[0].length;
        for (; j < flat.length && depth > 0; j++) {
          if (flat[j] === '{') depth++;
          else if (flat[j] === '}') depth--;
        }
        i = j;
      }
      return out + flat.slice(i);
    }

    // The declarations a selector gets in css (any rule whose selector list
    // names it exactly).
    function decls(css: string, selector: string): string {
      return rules(css)
        .filter((r) => r.sel.split(',').map((s) => s.trim().replace(/\s+/g, ' ')).includes(selector))
        .map((r) => r.body)
        .join(';');
    }

    const artNames = ['arch-dark', 'arch-light', 'gate-dark', 'gate-light'] as const;
    const art = (name: string) => readFileSync(join(__dirname, 'art', `${name}.svg`), 'utf-8');

    it('every shared class exists', () => {
      const classes = [
        'pc-page', 'pc-main', 'pc-main--wide', 'pc-foot', 'pc-sub', 'pc-mono', 'pc-code',
        'pc-top', 'pc-brand', 'pc-nav', 'pc-who',
        'pc-imp',
        'pc-card', 'pc-title', 'pc-h2', 'pc-brandline', 'pc-who-line', 'pc-mark-bars',
        'pc-btn', 'pc-btn--primary', 'pc-btn--danger', 'pc-btn--ghost', 'pc-btn--sm', 'pc-btn--block',
        'pc-actions', 'pc-inline-form',
        'pc-alert', 'pc-alert--info', 'pc-alert--success', 'pc-alert--warn', 'pc-alert--danger',
        'pc-field', 'pc-label', 'pc-input', 'pc-input--mono', 'pc-pw', 'pc-hint', 'pc-ferr',
        'pc-req', 'pc-check', 'pc-choices', 'pc-choice',
        'pc-options', 'pc-option', 'pc-list', 'pc-links', 'pc-kv', 'pc-steps', 'pc-steps--row',
        'pc-head', 'pc-tiles', 'pc-tile', 'pc-panels', 'pc-empty',
        'pc-arch', 'pc-gate', 'pc-art-on',
      ];
      const selectors = rules(baseCSS).map((r) => r.sel).join('\n');
      const missing = classes.filter((c) => !new RegExp(`\\.${c}(?![\\w-])`).test(selectors));
      expect(missing).toEqual([]);
      expect(selectors).toMatch(/\.pc-imp \.sp(?![\w-])/);
      expect(selectors).toMatch(/\.pc-gate\.up(?![\w-])/);
      expect(decls(baseCSS, '.pc-inline-form')).toMatch(/display: contents/);
      expect(decls(baseCSS, '.pc-mark-bars')).toMatch(/fill: var\(--pc-mark-bars\)/);
    });

    it('drops the old base classes', () => {
      expect(baseCSS).not.toMatch(/\.pc-sitebar/);
      expect(baseCSS).not.toMatch(/\.pc-field\s+(input|select|textarea)/);
    });

    it('.ic icon dimensions', () => {
      const icDecls = decls(baseCSS, '.ic');
      expect(icDecls).toMatch(/width: 16px/);
      expect(icDecls).toMatch(/height: 16px/);

      const icSmDecls = decls(baseCSS, '.ic.sm');
      expect(icSmDecls).toMatch(/width: 14px/);
      expect(icSmDecls).toMatch(/height: 14px/);
    });

    it('phone rules are one media query', () => {
      const allowed = [
        '(max-width: 640px)',
        '(prefers-color-scheme: light)',
        '(forced-colors: active)',
        '(prefers-reduced-motion: reduce)',
      ];
      const conds = [...baseCSS.matchAll(/@media\s*([^{]+?)\s*\{/g)].map((m) => m[1].replace(/\s+/g, ' '));
      expect(conds.length).toBeGreaterThan(0);
      expect(conds.filter((c) => !allowed.includes(c))).toEqual([]);
    });

    it('no font-face, import or layer', () => {
      expect(baseCSS).not.toMatch(/@font-face/);
      expect(baseCSS).not.toMatch(/@import/);
      expect(baseCSS).not.toMatch(/@layer/);
      expect(baseCSS).not.toMatch(/!important/);
    });

    it('only data: SVG URLs', () => {
      const urls = [...baseCSS.matchAll(/url\(/g)];
      expect(urls.length).toBe(4);
      const data = [...baseCSS.matchAll(/url\("data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)"\)/g)];
      expect(data.length).toBe(4);
      const decoded = data.map((m) => Buffer.from(m[1], 'base64').toString('utf-8')).sort();
      expect(decoded).toEqual(artNames.map(art).sort());
    });

    it('art files are bare SVG (no title, no comments)', () => {
      for (const name of artNames) {
        const svg = art(name);
        expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
        expect(svg).not.toMatch(/<title|<!--/);
      }
    });

    it('art colours are the tokens', () => {
      for (const theme of ['dark', 'light'] as const) {
        const t = tokens.art[theme];
        for (const [kind, fill, opacity] of [
          ['arch', t.arch, t.archOpacity],
          ['gate', t.bars, t.barsOpacity],
        ] as const) {
          const svg = art(`${kind}-${theme}`);
          const fills = [...svg.matchAll(/fill="([^"]+)"/g)].map((m) => m[1]);
          const opacities = [...svg.matchAll(/opacity="([^"]+)"/g)].map((m) => parseFloat(m[1]));
          expect(fills).toEqual([fill]);
          expect(opacities).toEqual([opacity]);
        }
      }
    });

    it('art geometry is the theme sheet unit, and still', () => {
      expect(decls(baseCSS, ':root')).toMatch(/--pc-u: min\(calc\(100vh \/ 35\), calc\(100vw \/ 33\)\)/);
      const both = decls(baseCSS, '.pc-arch') + decls(baseCSS, '.pc-gate');
      expect(decls(baseCSS, '.pc-arch')).toMatch(/position: fixed/);
      expect(decls(baseCSS, '.pc-gate')).toMatch(/position: fixed/);
      expect(both).toMatch(/bottom: 0/);
      expect(decls(baseCSS, '.pc-arch')).toMatch(/width: calc\(32 \* var\(--pc-u\)\)/);
      expect(decls(baseCSS, '.pc-arch')).toMatch(/height: calc\(34 \* var\(--pc-u\)\)/);
      expect(decls(baseCSS, '.pc-gate')).toMatch(/width: calc\(24 \* var\(--pc-u\)\)/);
      expect(decls(baseCSS, '.pc-gate')).toMatch(/height: calc\(30 \* var\(--pc-u\)\)/);
      expect(decls(baseCSS, '.pc-gate')).toMatch(/background-position-y: calc\(-4 \* var\(--pc-u\)\)/);
      expect(decls(baseCSS, '.pc-gate.up')).toMatch(/background-position-y: calc\(-38 \* var\(--pc-u\)\)/);
      expect(baseCSS).not.toMatch(/animation(-[a-z-]+)?\s*:|@keyframes/);
    });

    it('light art under prefers-color-scheme and [data-theme=light]', () => {
      const light = media(baseCSS, '(prefers-color-scheme: light)');
      for (const sel of [':root:not([data-theme]) .pc-arch', ':root:not([data-theme]) .pc-gate']) {
        expect(decls(light, sel)).toMatch(/background-image/);
      }
      for (const sel of [':root[data-theme=light] .pc-arch', ':root[data-theme=light] .pc-gate']) {
        expect(decls(baseCSS, sel)).toMatch(/background-image/);
      }
    });

    it('touch targets on phone', () => {
      const phone = media(baseCSS, '(max-width: 640px)');
      expect(phone.length).toBeGreaterThan(0);
      for (const sel of ['.pc-btn', '.pc-nav a', '.pc-input', '.pc-option', '.pc-choice']) {
        expect(decls(phone, sel), sel).toMatch(/min-height: var\(--pc-touch\)/);
      }
    });

    it('.pc-btn has min-height: var(--pc-touch)', () => {
      // Outside any @media: the phone rule alone must not satisfy it.
      expect(decls(outsideMedia(baseCSS), '.pc-btn')).toMatch(/min-height: var\(--pc-touch\)/);
    });

    it('focus ring', () => {
      const focus = rules(baseCSS).filter((r) => r.sel.includes(':focus-visible'));
      expect(focus.length).toBeGreaterThan(0);
      for (const r of focus) expect(r.body).toMatch(/outline: 2px solid var\(--pc-focus\)/);
    });

    it('reduced motion', () => {
      const reduce = media(baseCSS, '(prefers-reduced-motion: reduce)');
      for (const sel of ['.pc-btn', '.pc-nav a', '.pc-option']) {
        expect(decls(reduce, sel), sel).toMatch(/transition: none/);
      }
      // Every selector with a transition anywhere is reset there.
      const moving = rules(outsideMedia(baseCSS))
        .filter((r) => /transition(-[a-z]+)?\s*:/.test(r.body))
        .flatMap((r) => r.sel.split(',').map((s) => s.trim().replace(/\s+/g, ' ')));
      expect(moving.length).toBeGreaterThan(0);
      for (const sel of moving) expect(decls(reduce, sel), sel).toMatch(/transition: none/);
      expect(rules(media(baseCSS, '(max-width: 640px)')).filter((r) => /transition(-[a-z]+)?\s*:/.test(r.body))).toEqual([]);
    });

    it('forced colours', () => {
      const forced = media(baseCSS, '(forced-colors: active)');
      for (const sel of ['.pc-btn', '.pc-input', '.pc-alert', '.pc-imp']) {
        expect(decls(forced, sel), sel).toMatch(/border: 1px solid CanvasText/);
      }
      expect(decls(forced, '.pc-nav a[aria-current=page]')).toMatch(/border: 1px solid CanvasText/);
    });

    it('forced colours never override the focus ring', () => {
      // An outline in the forced-colors block could out-rank
      // .pc-page :focus-visible; only a rule that excludes focus may set one.
      const forced = media(baseCSS, '(forced-colors: active)');
      const outlines = rules(forced).filter(
        (r) => /(^|;)\s*outline(-[a-z]+)?\s*:/.test(r.body) && !r.sel.includes(':not(:focus-visible)')
      );
      expect(outlines.map((r) => r.sel)).toEqual([]);
    });

    it('size budget', () => {
      const raw = Buffer.byteLength(baseCSS);
      const gz = gzipSync(baseCSS, { level: 9 }).length;
      expect(raw).toBeLessThanOrEqual(20480);
      expect(gz).toBeLessThanOrEqual(4608);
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

    it('every @font-face unicode-range in theme.css covers the arrows', () => {
      // theme.css has no @font-face today; any it gains must cover them.
      const themeCSS = readFileSync(join(distDir, 'theme.css'), 'utf-8');
      expect(uncovered(themeCSS)).toEqual([]);
    });
  });

  // The donuts' categorical slots (Plan 5 Task 10): Next-only, in theme.css
  // (never in the pinned shared portcullis-tokens.css), both themes, the
  // same four selectors as the tokens; the committed theme.css is the build's.
  describe('categorical slots in theme.css', () => {
    const SLOTS = [
      ['1', 'c1'], ['2', 'c2'], ['3', 'c3'], ['4', 'c4'], ['5', 'c5'], ['6', 'c6'], ['7', 'c7'],
      ['core', 'core'], ['more', 'more'], ['other', 'other'], ['free', 'free'],
    ] as const;

    it('the committed theme.css is the generated one', () => {
      const built = readFileSync(join(distDir, 'theme.css'), 'utf-8');
      expect(readFileSync(join(__dirname, 'theme.css'), 'utf-8')).toBe(built);
    });

    it('--pc-cat-* in both themes, mapped to --color-cat-*', () => {
      const themeCSS = readFileSync(join(distDir, 'theme.css'), 'utf-8');
      const blocks: [RegExp, 'dark' | 'light'][] = [
        [/(?:^|\n):root\s*\{([^}]+)\}/, 'dark'],
        [/:root:not\(\[data-theme\]\)\s*\{([^}]+)\}/, 'light'],
        [/:root\[data-theme=dark\]\s*\{([^}]+)\}/, 'dark'],
        [/:root\[data-theme=light\]\s*\{([^}]+)\}/, 'light'],
      ];
      for (const [re, theme] of blocks) {
        const m = themeCSS.match(re);
        expect(m, String(re)).toBeTruthy();
        for (const [css, key] of SLOTS) expect(m![1]).toContain(`--pc-cat-${css}: ${tokens.cat[theme][key]};`);
      }
      for (const [css] of SLOTS) expect(themeCSS).toContain(`--color-cat-${css}: var(--pc-cat-${css});`);
      expect(tokensCSS).not.toContain('--pc-cat-');
    });
  });
});
