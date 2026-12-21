import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { createColumnHelper } from '@tanstack/react-table';
import { DataTable } from './data-table';

type TestData = {
  id: string;
  name: string;
  status: string;
};

const columnHelper = createColumnHelper<TestData>();

const columns = [
  columnHelper.accessor('id', {
    header: 'ID',
    cell: (info) => info.getValue(),
  }),
  columnHelper.accessor('name', {
    header: 'Name',
    cell: (info) => info.getValue(),
  }),
  columnHelper.accessor('status', {
    header: 'Status',
    cell: (info) => info.getValue(),
  }),
];

const columnsWithFunctionHeader = [
  columnHelper.accessor('id', {
    header: () => <span>ID Column</span>,
    cell: (info) => info.getValue(),
    meta: { label: 'ID' },
  }),
  columnHelper.accessor('name', {
    header: 'Name',
    cell: (info) => info.getValue(),
  }),
];

const data: TestData[] = [
  { id: '1', name: 'Item One', status: 'Active' },
  { id: '2', name: 'Item Two', status: 'Inactive' },
];

describe('DataTable', () => {
  let matchMediaMock: (query: string) => MediaQueryList;
  let listeners: Array<(event: MediaQueryListEvent) => void> = [];

  beforeEach(() => {
    listeners = [];
    matchMediaMock = vi.fn((query: string) => ({
      matches: query === '(min-width: 768px)' ? false : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn((_, handler) => {
        listeners.push(handler as (event: MediaQueryListEvent) => void);
      }),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as (query: string) => MediaQueryList;

    vi.stubGlobal('matchMedia', matchMediaMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders stacked layout in narrow viewport (< 768px)', () => {
    // Mock matchMedia to return false (narrow viewport)
    matchMediaMock = vi.fn((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as (query: string) => MediaQueryList;
    vi.stubGlobal('matchMedia', matchMediaMock);

    render(<DataTable columns={columns} data={data} />);

    // Should not have a table element
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    // Should have label/value pairs for every cell
    // Row 1 cells
    const row1Labels = screen.getAllByText('ID');
    expect(row1Labels.length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('1')).toBeInTheDocument();

    const nameLabels = screen.getAllByText('Name');
    expect(nameLabels.length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Item One')).toBeInTheDocument();

    const statusLabels = screen.getAllByText('Status');
    expect(statusLabels.length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Active')).toBeInTheDocument();

    // Row 2 cells
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('Item Two')).toBeInTheDocument();
    expect(screen.getByText('Inactive')).toBeInTheDocument();
  });

  it('renders table layout in wide viewport (>= 768px)', () => {
    // Mock matchMedia to return true (wide viewport)
    matchMediaMock = vi.fn((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as (query: string) => MediaQueryList;
    vi.stubGlobal('matchMedia', matchMediaMock);

    render(<DataTable columns={columns} data={data} />);

    // Should have a table element
    expect(screen.getByRole('table')).toBeInTheDocument();
  });

  it('meets accessibility standards', async () => {
    matchMediaMock = vi.fn((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as (query: string) => MediaQueryList;
    vi.stubGlobal('matchMedia', matchMediaMock);

    const { container } = render(<DataTable columns={columns} data={data} />);
    const results = await axe(container, {
      rules: {
        'color-contrast': { enabled: false }, // Disabled due to jsdom canvas limitations
      },
    });
    expect(results.violations).toEqual([]);
  });
});

  it('renders function headers correctly in mobile view', () => {
    // Mock matchMedia to return false (narrow viewport)
    const narrowMock = vi.fn((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as (query: string) => MediaQueryList;
    vi.stubGlobal('matchMedia', narrowMock);

    render(<DataTable columns={columnsWithFunctionHeader} data={data} />);

    // Should show meta.label not function source (ID appears once per row)
    expect(screen.getAllByText('ID').length).toBeGreaterThan(0);
    expect(screen.queryByText('() =>')).not.toBeInTheDocument();
  });
