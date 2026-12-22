import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { BrandMark } from './brand-mark';

describe('BrandMark', () => {
  it('has aria-hidden', () => {
    const { container } = render(<BrandMark />);
    const svg = container.querySelector('svg');
    expect(svg).toBeTruthy();
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
  });

  it('uses --pc-mark-bars custom property', () => {
    const { container } = render(<BrandMark />);
    const svg = container.querySelector('svg');
    expect(svg?.innerHTML).toContain('var(--pc-mark-bars)');
  });

  it('uses --pc-mark-arch custom property', () => {
    const { container } = render(<BrandMark />);
    const svg = container.querySelector('svg');
    expect(svg?.innerHTML).toContain('var(--pc-mark-arch)');
  });

  it('contains no hard-coded arch color (#e8edf5)', () => {
    const { container } = render(<BrandMark />);
    const svg = container.querySelector('svg');
    expect(svg?.innerHTML).not.toContain('#e8edf5');
  });

  it('contains no hard-coded arch color (#171717)', () => {
    const { container } = render(<BrandMark />);
    const svg = container.querySelector('svg');
    expect(svg?.innerHTML).not.toContain('#171717');
  });

  it('applies className prop', () => {
    const { container } = render(<BrandMark className="test-class" />);
    const svg = container.querySelector('svg');
    expect(svg?.classList.contains('test-class')).toBe(true);
  });
});
