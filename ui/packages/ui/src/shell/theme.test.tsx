import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider, ThemeToggle, useTheme } from './theme';
import { THEME_KEY } from './theme-init';

function Show() {
  const { theme, setTheme } = useTheme();
  return (
    <>
      <p>theme={theme}</p>
      <button type="button" onClick={() => setTheme('light')}>
        light
      </button>
    </>
  );
}

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  delete document.documentElement.dataset.theme;
});

describe('ThemeProvider / useTheme', () => {
  it('reads the theme theme-init set on <html>', () => {
    document.documentElement.dataset.theme = 'light';
    render(
      <ThemeProvider>
        <Show />
      </ThemeProvider>
    );
    expect(screen.getByText('theme=light')).toBeInTheDocument();
  });

  it('setTheme stores pc-theme and sets data-theme', async () => {
    document.documentElement.dataset.theme = 'dark';
    render(
      <ThemeProvider>
        <Show />
      </ThemeProvider>
    );
    await userEvent.click(screen.getByRole('button', { name: 'light' }));
    expect(localStorage.getItem(THEME_KEY)).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(screen.getByText('theme=light')).toBeInTheDocument();
  });

  it('setTheme still switches when localStorage is blocked', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    render(
      <ThemeProvider>
        <Show />
      </ThemeProvider>
    );
    await userEvent.click(screen.getByRole('button', { name: 'light' }));
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('follows another tab (storage event)', () => {
    document.documentElement.dataset.theme = 'dark';
    render(
      <ThemeProvider>
        <Show />
      </ThemeProvider>
    );
    act(() => {
      localStorage.setItem(THEME_KEY, 'light');
      window.dispatchEvent(new StorageEvent('storage', { key: THEME_KEY, newValue: 'light' }));
    });
    expect(screen.getByText('theme=light')).toBeInTheDocument();
  });
});

describe('ThemeToggle', () => {
  it('names the theme it switches to and flips it, with a 44px target', async () => {
    document.documentElement.dataset.theme = 'dark';
    render(
      <ThemeProvider>
        <ThemeToggle />
      </ThemeProvider>
    );
    const toggle = screen.getByRole('button', { name: 'Switch to light theme' });
    expect(toggle.style.minHeight).toBe('var(--pc-touch)');
    expect(toggle.style.minWidth).toBe('var(--pc-touch)');
    await userEvent.click(toggle);
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(screen.getByRole('button', { name: 'Switch to dark theme' })).toBeInTheDocument();
  });
});
