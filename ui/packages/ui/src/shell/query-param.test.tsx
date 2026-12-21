import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { useQueryParam } from './query-param';

let search = '';
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search),
}));

function Show({ name }: { name: string }) {
  const v = useQueryParam(name);
  return <p>{v === null ? 'none' : `value=${v}`}</p>;
}

afterEach(() => {
  search = '';
});

describe('useQueryParam', () => {
  it('reads a query parameter', () => {
    search = '?id=nextcloud&tab=backups';
    render(<Show name="tab" />);
    expect(screen.getByText('value=backups')).toBeInTheDocument();
  });

  it('is null when missing', () => {
    search = '?tab=backups';
    render(<Show name="id" />);
    expect(screen.getByText('none')).toBeInTheDocument();
  });

  it('treats an empty value as missing', () => {
    search = '?id=';
    render(<Show name="id" />);
    expect(screen.getByText('none')).toBeInTheDocument();
  });
});
