/**
 * The WCAG contrast check the e2e suites share (settings-tab, expert).
 */
import type { Locator } from '@playwright/test';

/**
 * The WCAG contrast ratio of el's text colour (or its outline colour)
 * against the first opaque background behind it (any CSS colour syntax,
 * read through a canvas). An outline is checked against what is behind
 * the element, so its own background is skipped.
 */
export const contrastOf = (el: Locator, prop: 'color' | 'outlineColor' = 'color') =>
  el.evaluate((e, p) => {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    const rgba = (css: string) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#000';
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data);
    };
    const lum = ([r, g, b]: number[]) => {
      const [R, G, B] = [r!, g!, b!].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * R! + 0.7152 * G! + 0.0722 * B!;
    };
    let bg: number[] | null = null;
    for (let n: Element | null = p === 'outlineColor' ? e.parentElement : e; n; n = n.parentElement) {
      const v = getComputedStyle(n).backgroundColor;
      if (v && v !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(v)) {
        bg = rgba(v);
        break;
      }
    }
    bg = bg || rgba(getComputedStyle(document.body).backgroundColor);
    const fg = rgba(getComputedStyle(e)[p]);
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    return (a! + 0.05) / (b! + 0.05);
  }, prop);
