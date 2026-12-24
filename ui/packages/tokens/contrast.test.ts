import { describe, it, expect } from 'vitest';
import { tokens } from './tokens.js';

/**
 * WCAG relative luminance formula.
 * @see https://www.w3.org/WAI/GL/wiki/Relative_luminance
 */
function relativeLuminance(hex: string): number {
  const rgb = parseInt(hex.slice(1), 16);
  const r = (rgb >> 16) & 0xff;
  const g = (rgb >> 8) & 0xff;
  const b = rgb & 0xff;

  const [rs, gs, bs] = [r, g, b].map((c) => {
    const srgb = c / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
  });

  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
}

/**
 * WCAG contrast ratio.
 * @see https://www.w3.org/WAI/GL/wiki/Contrast_ratio
 */
function contrastRatio(fg: string, bg: string): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('WCAG contrast ratios', () => {
  describe('dark theme', () => {
    const theme = tokens.colors.dark;

    it('text on bg reaches at least 4.5:1', () => {
      const ratio = contrastRatio(theme.text, theme.bg);
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    });

    it('text on surface reaches at least 4.5:1', () => {
      const ratio = contrastRatio(theme.text, theme.surface);
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    });

    it('text on surface-2 reaches at least 4.5:1', () => {
      const ratio = contrastRatio(theme.text, theme.surface2);
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    });

    it('text-muted on bg reaches at least 4.5:1', () => {
      const ratio = contrastRatio(theme.textMuted, theme.bg);
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    });

    it('accent-fg on accent reaches at least 4.5:1', () => {
      const ratio = contrastRatio(theme.accentFg, theme.accent);
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    });

    it('info-fg on info reaches at least 4.5:1', () => {
      const ratio = contrastRatio(theme.infoFg, theme.info);
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    });

    it('warn-fg on warn reaches at least 4.5:1', () => {
      const ratio = contrastRatio(theme.warnFg, theme.warn);
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    });

    it('danger-fg on danger reaches at least 4.5:1', () => {
      const ratio = contrastRatio(theme.dangerFg, theme.danger);
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    });

    it('success-fg on success reaches at least 4.5:1', () => {
      const ratio = contrastRatio(theme.successFg, theme.success);
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    });

    it('focus on bg reaches at least 3:1', () => {
      const ratio = contrastRatio(theme.focus, theme.bg);
      expect(ratio).toBeGreaterThanOrEqual(3);
    });
  });

  describe('light theme', () => {
    const theme = tokens.colors.light;

    it('text on bg reaches at least 4.5:1', () => {
      const ratio = contrastRatio(theme.text, theme.bg);
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    });

    it('text on surface reaches at least 4.5:1', () => {
      const ratio = contrastRatio(theme.text, theme.surface);
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    });

    it('text on surface-2 reaches at least 4.5:1', () => {
      const ratio = contrastRatio(theme.text, theme.surface2);
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    });

    it('text-muted on bg reaches at least 4.5:1', () => {
      const ratio = contrastRatio(theme.textMuted, theme.bg);
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    });

    it('accent-fg on accent reaches at least 4.5:1', () => {
      const ratio = contrastRatio(theme.accentFg, theme.accent);
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    });

    it('info-fg on info reaches at least 4.5:1', () => {
      const ratio = contrastRatio(theme.infoFg, theme.info);
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    });

    it('warn-fg on warn reaches at least 4.5:1', () => {
      const ratio = contrastRatio(theme.warnFg, theme.warn);
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    });

    it('danger-fg on danger reaches at least 4.5:1', () => {
      const ratio = contrastRatio(theme.dangerFg, theme.danger);
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    });

    it('success-fg on success reaches at least 4.5:1', () => {
      const ratio = contrastRatio(theme.successFg, theme.success);
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    });

    it('focus on bg reaches at least 3:1', () => {
      const ratio = contrastRatio(theme.focus, theme.bg);
      expect(ratio).toBeGreaterThanOrEqual(3);
    });
  });
});

/** `over` at `alpha` over `base` (a Tailwind `bg-x/NN` tint), as #rrggbb. */
function tint(base: string, over: string, alpha: number): string {
  const ch = (hex: string, i: number) => parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16);
  return (
    '#' +
    [0, 1, 2]
      .map((i) => Math.round(ch(base, i) * (1 - alpha) + ch(over, i) * alpha).toString(16).padStart(2, '0'))
      .join('')
  );
}

// The current navigation item (AppShell's NavList: text-accent on
// bg-accent/10 over the sidebar's and the drawer's surface). accent/15
// was 4.26:1 in the light theme (axe, ui/e2e).
describe('the current navigation item', () => {
  for (const name of ['dark', 'light'] as const) {
    it(`${name}: accent on accent/10 over surface reaches at least 4.5:1`, () => {
      const theme = tokens.colors[name];
      expect(contrastRatio(theme.accent, tint(theme.surface, theme.accent, 0.1))).toBeGreaterThanOrEqual(4.5);
    });
  }
});

// Danger as text (text-danger-text: alerts, overdue notes). danger itself
// is a fill under danger-fg: as text it was 3.71:1 on the dark surface
// (axe, ui/e2e).
describe('danger-text', () => {
  for (const name of ['dark', 'light'] as const) {
    const theme = tokens.colors[name];
    for (const [bgName, bg] of [
      ['bg', theme.bg],
      ['surface', theme.surface],
      ['surface-2', theme.surface2],
    ] as const) {
      it(`${name}: danger-text on ${bgName} reaches at least 4.5:1`, () => {
        expect(contrastRatio(theme.dangerText, bg)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});

// Warn as text (text-warn-text: "waiting for the worker"). warn itself is a
// fill under warn-fg: as text it is 3.55:1 on the dark surface.
describe('warn-text', () => {
  for (const name of ['dark', 'light'] as const) {
    const theme = tokens.colors[name];
    for (const [bgName, bg] of [
      ['bg', theme.bg],
      ['surface', theme.surface],
      ['surface-2', theme.surface2],
    ] as const) {
      it(`${name}: warn-text on ${bgName} reaches at least 4.5:1`, () => {
        expect(contrastRatio(theme.warnText, bg)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});

// Info and success as text colors
describe('the *-text colours read on bg and surface', () => {
  for (const name of ['dark', 'light'] as const) {
    const theme = tokens.colors[name];
    for (const [colorName, color] of [
      ['infoText', theme.infoText],
      ['successText', theme.successText],
      ['warnText', theme.warnText],
      ['dangerText', theme.dangerText],
    ] as const) {
      it(`${name}: ${colorName} on bg reaches at least 4.5:1`, () => {
        expect(contrastRatio(color, theme.bg)).toBeGreaterThanOrEqual(4.5);
      });

      it(`${name}: ${colorName} on surface reaches at least 4.5:1`, () => {
        expect(contrastRatio(color, theme.surface)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});

// The donuts' categorical slots (Usage → Share, WCAG 1.4.11 non-text: 3:1
// on the card's surface). cat-1…7 and cat-core; more / other / free are
// neutral and exempt (Free is meant to recede), ruling R13.
describe('categorical slots', () => {
  for (const name of ['dark', 'light'] as const) {
    const cat = tokens.cat[name];
    const surface = tokens.colors[name].surface;
    it(`categorical slots reach 3:1 on surface in both themes (${name})`, () => {
      for (const slot of ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'core'] as const) {
        expect(contrastRatio(cat[slot], surface), `${name} cat-${slot}`).toBeGreaterThanOrEqual(3);
      }
    });
    it(`${name}: the slots are all different, the neutral ones defined`, () => {
      const slots = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'core'] as const;
      expect(new Set(slots.map((s) => cat[s].toLowerCase())).size).toBe(slots.length);
      for (const s of ['more', 'other', 'free'] as const) expect(cat[s]).toMatch(/^#[0-9a-f]{6}$/);
    });
  }
});

// Logo mark colors (WCAG 1.4.11 non-text: 3:1)
describe('logo mark arch color', () => {
  describe('dark theme', () => {
    const theme = tokens.colors.dark;

    it('mark-arch on bg reaches at least 3:1', () => {
      const ratio = contrastRatio(theme.markArch, theme.bg);
      expect(ratio).toBeGreaterThanOrEqual(3);
    });

    it('mark-arch on surface reaches at least 3:1', () => {
      const ratio = contrastRatio(theme.markArch, theme.surface);
      expect(ratio).toBeGreaterThanOrEqual(3);
    });
  });

  describe('light theme', () => {
    const theme = tokens.colors.light;

    it('mark-arch on bg reaches at least 3:1', () => {
      const ratio = contrastRatio(theme.markArch, theme.bg);
      expect(ratio).toBeGreaterThanOrEqual(3);
    });

    it('mark-arch on surface reaches at least 3:1', () => {
      const ratio = contrastRatio(theme.markArch, theme.surface);
      expect(ratio).toBeGreaterThanOrEqual(3);
    });
  });
});

// Button variants in every state (ruling R35: AA contrast for all variants)
// button.tsx line 14-17: variant classes define rest and hover; no :active class
// means active/pressed reuses rest colors. focus-visible (line 10) adds a ring.
describe('Button variants and states', () => {
  for (const name of ['dark', 'light'] as const) {
    describe(`${name} theme`, () => {
      const theme = tokens.colors[name];
      const pageOrSurface = name === 'dark' ? theme.bg : theme.surface;

      describe('default variant', () => {
        it('rest: accent-fg on accent reaches at least 4.5:1', () => {
          expect(contrastRatio(theme.accentFg, theme.accent)).toBeGreaterThanOrEqual(4.5);
        });

        it('hover: accent-fg on accent/90 reaches at least 4.5:1', () => {
          const hoverBg = tint(pageOrSurface, theme.accent, 0.9);
          expect(contrastRatio(theme.accentFg, hoverBg)).toBeGreaterThanOrEqual(4.5);
        });

        it('active/pressed: accent-fg on accent reaches at least 4.5:1 (no :active class, reuses rest)', () => {
          // button.tsx line 14: no :active pseudo-class, so active state = rest state
          expect(contrastRatio(theme.accentFg, theme.accent)).toBeGreaterThanOrEqual(4.5);
        });

        it('focus-visible: accent-fg on accent reaches at least 4.5:1 (content reuses rest)', () => {
          // button.tsx line 10: focus-visible adds a ring, button content stays rest colors
          expect(contrastRatio(theme.accentFg, theme.accent)).toBeGreaterThanOrEqual(4.5);
        });
      });

      describe('danger variant', () => {
        it('rest: danger-fg on danger reaches at least 4.5:1', () => {
          expect(contrastRatio(theme.dangerFg, theme.danger)).toBeGreaterThanOrEqual(4.5);
        });

        it('hover: danger-fg on danger/90 reaches at least 4.5:1', () => {
          const hoverBg = tint(pageOrSurface, theme.danger, 0.9);
          expect(contrastRatio(theme.dangerFg, hoverBg)).toBeGreaterThanOrEqual(4.5);
        });

        it('active/pressed: danger-fg on danger reaches at least 4.5:1 (no :active class, reuses rest)', () => {
          // button.tsx line 15: no :active pseudo-class
          expect(contrastRatio(theme.dangerFg, theme.danger)).toBeGreaterThanOrEqual(4.5);
        });

        it('focus-visible: danger-fg on danger reaches at least 4.5:1 (content reuses rest)', () => {
          expect(contrastRatio(theme.dangerFg, theme.danger)).toBeGreaterThanOrEqual(4.5);
        });
      });

      describe('outline variant', () => {
        it('rest: text on surface reaches at least 4.5:1', () => {
          expect(contrastRatio(theme.text, theme.surface)).toBeGreaterThanOrEqual(4.5);
        });

        it('hover: text on surface-2 reaches at least 4.5:1', () => {
          expect(contrastRatio(theme.text, theme.surface2)).toBeGreaterThanOrEqual(4.5);
        });

        it('active/pressed: text on surface reaches at least 4.5:1 (no :active class, reuses rest)', () => {
          // button.tsx line 16: no :active pseudo-class
          expect(contrastRatio(theme.text, theme.surface)).toBeGreaterThanOrEqual(4.5);
        });

        it('focus-visible: text on surface reaches at least 4.5:1 (content reuses rest)', () => {
          expect(contrastRatio(theme.text, theme.surface)).toBeGreaterThanOrEqual(4.5);
        });
      });

      describe('ghost variant', () => {
        it('rest: text on bg reaches at least 4.5:1', () => {
          expect(contrastRatio(theme.text, theme.bg)).toBeGreaterThanOrEqual(4.5);
        });

        it('hover: text on surface-2 reaches at least 4.5:1', () => {
          expect(contrastRatio(theme.text, theme.surface2)).toBeGreaterThanOrEqual(4.5);
        });

        it('active/pressed: text on bg reaches at least 4.5:1 (no :active class, reuses rest)', () => {
          // button.tsx line 17: no :active pseudo-class
          expect(contrastRatio(theme.text, theme.bg)).toBeGreaterThanOrEqual(4.5);
        });

        it('focus-visible: text on bg reaches at least 4.5:1 (content reuses rest)', () => {
          expect(contrastRatio(theme.text, theme.bg)).toBeGreaterThanOrEqual(4.5);
        });
      });

      // Focus ring (button.tsx line 10: focus-visible:ring-2 ring-focus)
      // Non-text contrast requirement: ≥ 3:1
      it('focus ring on bg reaches at least 3:1', () => {
        expect(contrastRatio(theme.focus, theme.bg)).toBeGreaterThanOrEqual(3);
      });

      it('focus ring on surface reaches at least 3:1', () => {
        expect(contrastRatio(theme.focus, theme.surface)).toBeGreaterThanOrEqual(3);
      });
    });
  }
});
