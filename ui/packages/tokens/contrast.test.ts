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
