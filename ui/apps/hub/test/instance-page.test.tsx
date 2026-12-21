import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import InstancePage from '../app/apps/instance/page';

let search = '';
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search),
  usePathname: () => '/apps/instance',
}));

afterEach(() => {
  cleanup();
  search = '';
});

describe('/apps/instance', () => {
  it('without an id renders <NotFound what="instance">', () => {
    render(<InstancePage />);
    expect(screen.getByRole('heading', { name: 'instance not found' })).toBeTruthy();
  });

  it('with an empty id renders <NotFound>', () => {
    search = '?id=';
    render(<InstancePage />);
    expect(screen.getByRole('heading', { name: 'instance not found' })).toBeTruthy();
  });

  it('with an id renders the instance placeholder', () => {
    search = '?id=nextcloud';
    render(<InstancePage />);
    expect(screen.queryByRole('heading', { name: 'instance not found' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'nextcloud' })).toBeTruthy();
  });
});
