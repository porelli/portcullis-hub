import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { createColumnHelper, type ColumnDef } from '@tanstack/react-table';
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

const data: TestData[] = [
  { id: '1', name: 'Item One', status: 'Active' },
  { id: '2', name: 'Item Two', status: 'Inactive' },
  { id: '3', name: 'Item Three', status: 'Pending' },
];

/** Stub window.matchMedia so `(min-width: 768px)` reports `wide`. Restored in afterEach. */
function stubViewport(wide: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: wide,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
  );
}

/** Every stacked row card as [[label, value], ...], read from its <dt>/<dd> pairs. */
function stackedPairs(container: HTMLElement): string[][][] {
  return Array.from(container.querySelectorAll('dl')).map((dl) =>
    Array.from(dl.children).map((group) => {
      const dt = group.querySelector(':scope > dt');
      const dd = group.querySelector(':scope > dd');
      expect(dt, 'each pair has a <dt> label').not.toBeNull();
      expect(dd, 'each pair has a <dd> value').not.toBeNull();
      return [dt!.textContent ?? '', dd!.textContent ?? ''];
    })
  );
}

/** Function source leaking into the DOM (e.g. `String(header)`). */
function expectNoFunctionSource(container: HTMLElement) {
  const text = container.textContent ?? '';
  expect(text).not.toMatch(/=>|function|return|jsx|props/);
}

describe('DataTable', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders stacked layout in a 390 px viewport: a label/value pair for every cell of every row', () => {
    stubViewport(false);
    const { container } = render(
      <div style={{ width: 390 }}>
        <DataTable columns={columns} data={data} />
      </div>
    );

    expect(container.querySelector('table')).toBeNull();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    expect(stackedPairs(container)).toEqual(
      data.map((row) => [
        ['ID', row.id],
        ['Name', row.name],
        ['Status', row.status],
      ])
    );
  });

  it('renders table layout in wide viewport (>= 768px)', () => {
    stubViewport(true);
    render(<DataTable columns={columns} data={data} />);
    expect(screen.getByRole('table')).toBeInTheDocument();
  });

  it('meets accessibility standards (table layout)', async () => {
    stubViewport(true);
    const { container } = render(<DataTable columns={columns} data={data} />);
    const results = await axe(container, {
      rules: { 'color-contrast': { enabled: false } }, // jsdom has no canvas
    });
    expect(results.violations).toEqual([]);
  });

  it('meets accessibility standards (stacked layout)', async () => {
    stubViewport(false);
    const { container } = render(<DataTable columns={columns} data={data} />);
    const results = await axe(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(results.violations).toEqual([]);
  });

  it('uses meta.label over a function header', () => {
    stubViewport(false);
    const cols = [
      columnHelper.accessor('id', {
        header: () => <span>ID Column</span>,
        cell: (info) => info.getValue(),
        meta: { label: 'ID' },
      }),
    ];
    const { container } = render(<DataTable columns={cols} data={data} />);
    expect(stackedPairs(container)).toEqual(data.map((row) => [['ID', row.id]]));
    expectNoFunctionSource(container);
  });

  it('renders a function header without meta.label, never its source', () => {
    stubViewport(false);
    const cols = [
      columnHelper.accessor('name', {
        header: () => <span>Display name</span>,
        cell: (info) => info.getValue(),
      }),
      // A common sort-header shape: reads the header context's column.
      columnHelper.accessor('status', {
        header: ({ column }) => <span>{column.id}</span>,
        cell: (info) => info.getValue(),
      }),
    ];
    const { container } = render(<DataTable columns={cols} data={data} />);
    expect(stackedPairs(container)).toEqual(
      data.map((row) => [
        ['Display name', row.name],
        ['status', row.status],
      ])
    );
    expectNoFunctionSource(container);
  });

  it('falls back to the column id when there is no header', () => {
    stubViewport(false);
    const cols: ColumnDef<TestData, string>[] = [
      { accessorKey: 'name' },
      { id: 'state', accessorFn: (r) => r.status },
    ];
    const { container } = render(<DataTable columns={cols} data={data} />);
    expect(stackedPairs(container)).toEqual(
      data.map((row) => [
        ['name', row.name],
        ['state', row.status],
      ])
    );
    expectNoFunctionSource(container);
  });

  it('falls back to the column id when a function header renders nothing', () => {
    stubViewport(false);
    const cols = [
      columnHelper.accessor('id', { header: () => null, cell: (info) => info.getValue() }),
      columnHelper.accessor('name', { header: () => '', cell: (info) => info.getValue() }),
      columnHelper.accessor('status', { header: () => undefined, cell: (info) => info.getValue() }),
    ];
    const { container } = render(<DataTable columns={cols} data={data} />);
    expect(stackedPairs(container)).toEqual(
      data.map((row) => [
        ['id', row.id],
        ['name', row.name],
        ['status', row.status],
      ])
    );
  });

  it('picks the header context by column id under grouped headers', () => {
    stubViewport(false);
    // Mixed accessor + group columns: TanStack's documented array type is ColumnDef<T, any>[].
    const cols: ColumnDef<TestData, any>[] = [
      columnHelper.accessor('id', { header: ({ header }) => `h:${header.column.id}` }),
      columnHelper.group({
        id: 'grp',
        header: 'Group',
        columns: [
          columnHelper.accessor('name', { header: ({ header }) => `h:${header.column.id}` }),
          columnHelper.accessor('status', { header: ({ header }) => `h:${header.column.id}` }),
        ],
      }),
    ];
    const { container } = render(<DataTable columns={cols} data={data} />);
    expect(stackedPairs(container)).toEqual(
      data.map((row) => [
        ['h:id', row.id],
        ['h:name', row.name],
        ['h:status', row.status],
      ])
    );
  });

  it('puts rowProps on each table row and each stacked card', () => {
    const rowProps = (row: TestData) => ({ 'data-row': row.id });
    stubViewport(true);
    const wide = render(<DataTable columns={columns} data={data} rowProps={rowProps} />);
    expect([...wide.container.querySelectorAll('tbody tr')].map((tr) => tr.getAttribute('data-row'))).toEqual(['1', '2', '3']);
    wide.unmount();
    stubViewport(false);
    const narrow = render(<DataTable columns={columns} data={data} rowProps={rowProps} />);
    expect([...narrow.container.querySelectorAll('dl')].map((dl) => dl.getAttribute('data-row'))).toEqual(['1', '2', '3']);
  });

  it('renders renderCard for each stacked row instead of the label/value pairs', () => {
    stubViewport(false);
    const { container } = render(
      <DataTable
        columns={columns}
        data={data}
        rowProps={(row) => ({ 'data-row': row.id })}
        renderCard={(row) => <p>card {row.name}</p>}
      />
    );
    expect(container.querySelectorAll('dl')).toHaveLength(0);
    const cards = [...container.querySelectorAll('[data-row]')];
    expect(cards.map((c) => c.textContent)).toEqual(['card Item One', 'card Item Two', 'card Item Three']);
  });

  it('columnVisibility hides columns in the table and the stacked pairs', () => {
    stubViewport(true);
    const { container, rerender } = render(<DataTable columns={columns} data={data} columnVisibility={{ name: false }} />);
    expect([...container.querySelectorAll('th')].map((th) => th.textContent)).toEqual(['ID', 'Status']);
    expect(container.querySelectorAll('tbody tr:first-child td')).toHaveLength(2);
    rerender(<DataTable columns={columns} data={data} columnVisibility={{}} />);
    expect([...container.querySelectorAll('th')].map((th) => th.textContent)).toEqual(['ID', 'Name', 'Status']);
    cleanup();
    stubViewport(false);
    const stacked = render(<DataTable columns={columns} data={data} columnVisibility={{ status: false }} />);
    expect(stackedPairs(stacked.container)[0]).toEqual([
      ['ID', '1'],
      ['Name', 'Item One'],
    ]);
  });
});
