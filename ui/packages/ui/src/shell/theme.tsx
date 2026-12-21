'use client';

/**
 * <ThemeProvider> + useTheme(): the theme /theme-init.js set on
 * <html data-theme> before paint, and a setter that stores the choice per
 * browser (localStorage pc-theme). Until the user picks one, it follows
 * prefers-color-scheme, live. Another tab's choice follows through the
 * storage event.
 */
import * as React from 'react';
import { Moon, Sun } from 'lucide-react';
import { cn } from '../lib/utils';
import { THEME_KEY, parseTheme, prefersLight, readStoredTheme, resolveTheme, type Theme } from './theme-init';

export type { Theme };

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

function apply(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  notify();
}

function subscribe(callback: () => void) {
  listeners.add(callback);
  const onStorage = (e: StorageEvent) => {
    if (e.key === THEME_KEY || e.key === null) apply(resolveTheme(readStoredTheme(window), prefersLight(window)));
  };
  // Follow the OS while the user hasn't chosen.
  let media: MediaQueryList | null = null;
  const onMedia = () => {
    if (!readStoredTheme(window)) apply(resolveTheme(null, prefersLight(window)));
  };
  try {
    media = window.matchMedia('(prefers-color-scheme: light)');
    media.addEventListener('change', onMedia);
  } catch {
    media = null;
  }
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(callback);
    window.removeEventListener('storage', onStorage);
    media?.removeEventListener('change', onMedia);
  };
}

function getSnapshot(): Theme {
  return parseTheme(document.documentElement.dataset.theme) ?? resolveTheme(null, prefersLight(window));
}

// The static export renders dark (the default); the client corrects it after hydration.
const getServerSnapshot = (): Theme => 'dark';

export function setTheme(theme: Theme) {
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Storage blocked: the choice lasts for this page only.
  }
  apply(theme);
}

type ThemeValue = { theme: Theme; setTheme: (theme: Theme) => void };

const ThemeContext = React.createContext<ThemeValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const theme = React.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const value = React.useMemo(() => ({ theme, setTheme }), [theme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeValue {
  const value = React.useContext(ThemeContext);
  if (!value) throw new Error('useTheme() needs a <ThemeProvider> above it');
  return value;
}

export function ThemeToggle({ className }: { className?: string }) {
  const { theme, setTheme: set } = useTheme();
  const next: Theme = theme === 'dark' ? 'light' : 'dark';
  const label = `Switch to ${next} theme`;
  return (
    <button
      type="button"
      onClick={() => set(next)}
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex items-center justify-center rounded text-text-muted hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
        className
      )}
      style={{ minHeight: 'var(--pc-touch)', minWidth: 'var(--pc-touch)' }}
    >
      {theme === 'dark' ? <Sun className="h-5 w-5" aria-hidden="true" /> : <Moon className="h-5 w-5" aria-hidden="true" />}
    </button>
  );
}
