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

  it('colours the arch by its class, not a fill attribute (reaches a <use> copy too)', () => {
    const { container } = render(<BrandMark />);
    const arches = container.querySelectorAll('svg path.pc-mark-arch');
    expect(arches).toHaveLength(1);
    const arch = arches[0]!;
    expect(arch.hasAttribute('fill')).toBe(false);
    expect(arch.getAttribute('d')).toMatch(/^M2 30V16a14 14/);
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
