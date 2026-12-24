/**
 * Design tokens for Portcullis. Single source of truth.
 * Colors derived from the Raised-gate logo (web/mark.svg).
 */

export const tokens = {
  colors: {
    dark: {
      // Dark theme - derived from Raised-gate logo (web/mark.svg)
      // Logo colors: gold #e3ac52, light gray #e8edf5
      bg: '#0a0a0a',
      surface: '#171717',
      surface2: '#262626',
      border: '#404040',
      text: '#fafafa',
      textMuted: '#a3a3a3',
      accent: '#14b8a6', // teal-500
      accentFg: '#042f2e', // dark teal for contrast
      info: '#2563eb', // blue-600
      infoFg: '#eff6ff', // blue-50
      infoText: '#93c5fd', // blue-300: info as text
      warn: '#b45309', // amber-700 (darker for contrast)
      warnFg: '#ffffff', // white for better contrast
      warnText: '#f59e0b', // amber-500: warn as text (warn itself is a fill)
      danger: '#dc2626', // red-600
      dangerFg: '#ffffff', // white for better contrast
      dangerText: '#f87171', // red-400: danger as text (danger itself is a fill)
      success: '#047857', // emerald-700 (darker for contrast)
      successFg: '#ffffff', // white for better contrast
      successText: '#34d399', // emerald-400: success as text
      focus: '#14b8a6', // teal-500
      markBars: '#e3ac52', // logo gold bars (same in both themes)
      markArch: '#e8edf5', // logo arch light gray
    },
    light: {
      // Light theme - derived from Raised-gate logo
      bg: '#ffffff',
      surface: '#fafafa',
      surface2: '#f5f5f5',
      border: '#e5e5e5',
      text: '#171717',
      textMuted: '#525252',
      accent: '#0b726a', // teal-700 darkened for button hover contrast (R35)
      accentFg: '#f0fdfa', // teal-50
      info: '#1e40af', // blue-800
      infoFg: '#eff6ff', // blue-50
      infoText: '#1e40af', // blue-800: info as text
      warn: '#b45309', // amber-700
      warnFg: '#fffbeb', // amber-50
      warnText: '#b45309', // amber-700: warn as text
      danger: '#b91c1c', // red-700
      dangerFg: '#fef2f2', // red-50
      dangerText: '#b91c1c', // red-700: danger as text
      success: '#047857', // emerald-700
      successFg: '#ecfdf5', // emerald-50
      successText: '#047857', // emerald-700: success as text
      focus: '#0b726a', // matches accent (R35)
      markBars: '#e3ac52', // logo gold bars (same in both themes)
      markArch: '#171717', // logo arch dark (matches text)
    },
  },
  spacing: {
    // 4px scale
    1: '4px',
    2: '8px',
    3: '12px',
    4: '16px',
    5: '20px',
    6: '24px',
    7: '28px',
    8: '32px',
    9: '36px',
    10: '40px',
    11: '44px',
    12: '48px',
  },
  radius: '6px',
  touch: '44px',
  fonts: {
    sans: 'Inter Variable, system-ui, sans-serif',
    mono: 'JetBrains Mono Variable, ui-monospace, monospace',
  },
  // The donuts' categorical slots (Usage → Share): --pc-cat-* in theme.css
  // (Next-only; not in the shared portcullis-tokens.css). The dataviz
  // reference palette (ruling R13); c1…c7 and core reach 3:1 on surface
  // (contrast.test.ts); more / other / free are neutral and may recede.
  // Light c2…c5 are darkened minimally (same hue) to reach 3:1 on #fafafa:
  // c2 #f47230, c3 #00b894, c4 #f2a600, c5 #ee7fac in the reference.
  cat: {
    dark: {
      c1: '#338ced',
      c2: '#e76624',
      c3: '#00a888',
      c4: '#d28e05',
      c5: '#e24d8b',
      c6: '#0aac23', // also the images slot "Unused images" hatches
      c7: '#9887ef',
      core: '#eb6263',
      more: '#737373',
      other: '#737373',
      free: '#262626',
    },
    light: {
      c1: '#257de0',
      c2: '#f3651e',
      c3: '#00a484',
      c4: '#c38500',
      c5: '#ea6299',
      c6: '#008a17', // also the images slot "Unused images" hatches
      c7: '#6a4ce2',
      core: '#ec4647',
      more: '#a3a3a3',
      other: '#a3a3a3',
      free: '#e5e5e5',
    },
  },
  art: {
    dark: {
      arch: '#e8edf5',
      archOpacity: 0.9,
      bars: '#e3ac52',
      barsOpacity: 0.6,
    },
    light: {
      arch: '#1c2738',
      archOpacity: 0.6,
      bars: '#c48a2c',
      barsOpacity: 0.7,
    },
  },
};
