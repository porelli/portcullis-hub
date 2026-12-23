import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { AppLogo, logoSrc } from './app-logo';
import { AXE_RULES } from '../../test/test-render';

afterEach(cleanup);

describe('<AppLogo>', () => {
  it('shows the catalog logo as a decorative img', () => {
    const { container } = render(<AppLogo template="nextcloud" initials="N" logo />);
    const img = container.querySelector('img')!;
    expect(img).toHaveAttribute('src', '/api/catalog/nextcloud/logo.svg');
    expect(img).toHaveAttribute('alt', '');
    expect(logoSrc('a b')).toBe('/api/catalog/a%20b/logo.svg');
  });

  it('falls back to the initials without a logo, or when it fails to load', () => {
    const { container, rerender } = render(<AppLogo template="ghost" initials="Gh" />);
    expect(container.querySelector('img')).toBeNull();
    expect(container).toHaveTextContent('Gh');
    rerender(<AppLogo template="stalwart" initials="St" logo />);
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('img')).toBeNull();
    expect(container).toHaveTextContent('St');
  });

  it('passes axe', async () => {
    const { container } = render(
      <div>
        <AppLogo template="nextcloud" initials="N" logo />
        <AppLogo template="ghost" initials="Gh" />
      </div>
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
