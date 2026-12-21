import { describe, it, expect, vi } from 'vitest';
import { replaceLocation } from '../app/navigate';

describe('replaceLocation', () => {
  it('replaces the history entry (location.replace), never adds one', () => {
    const loc = { replace: vi.fn(), assign: vi.fn(), href: '' };
    replaceLocation('/apps/instance/?id=nextcloud', loc);
    expect(loc.replace).toHaveBeenCalledExactlyOnceWith('/apps/instance/?id=nextcloud');
    expect(loc.assign).not.toHaveBeenCalled();
    expect(loc.href).toBe('');
  });
});
