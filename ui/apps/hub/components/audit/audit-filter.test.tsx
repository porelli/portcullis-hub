/**
 * Plan 8 Task 5: <AuditFilter>, the old <select id="pd-audit-filter"
 * data-on="audit-filter"> as a segmented radio group named "Show".
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES, stubWide } from '../../test/test-render';
import type { AuditFilter as Filter } from '../../lib/audit/model';
import { AuditFilter } from './audit-filter';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Harness({ onChange }: { onChange: (f: Filter) => void }) {
  const [v, setV] = React.useState<Filter>('all');
  return (
    <AuditFilter
      value={v}
      onChange={(f) => {
        setV(f);
        onChange(f);
      }}
    />
  );
}

describe('<AuditFilter>', () => {
  it('three choices change the filter', async () => {
    stubWide(true);
    const onChange = vi.fn();
    const { container } = render(<Harness onChange={onChange} />);
    const group = screen.getByRole('radiogroup', { name: 'Show' });
    expect(group.id).toBe('pd-audit-filter');
    expect(group.getAttribute('data-on')).toBe('audit-filter');
    expect(container.querySelector('select')).toBeNull();
    const radios = screen.getAllByRole('radio') as HTMLInputElement[];
    expect(radios.map((r) => r.labels?.[0]?.textContent)).toEqual([
      'All changes',
      'Changes made via AI',
      'Via AI, with the AI requests (access log)',
    ]);
    expect(radios.map((r) => r.value)).toEqual(['all', 'ai', 'access']);
    expect(screen.getByRole('radio', { name: 'All changes' })).toBeChecked();

    await userEvent.click(screen.getByRole('radio', { name: 'Changes made via AI' }));
    expect(onChange).toHaveBeenLastCalledWith('ai');
    expect(screen.getByRole('radio', { name: 'Changes made via AI' })).toBeChecked();

    // The keyboard: arrows move between the choices (one tab stop, native radios).
    await userEvent.keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenLastCalledWith('access');
    expect(screen.getByRole('radio', { name: 'Via AI, with the AI requests (access log)' })).toBeChecked();
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Via AI, with the AI requests (access log)' }));
    await userEvent.keyboard('{ArrowLeft}');
    expect(onChange).toHaveBeenLastCalledWith('ai');
    expect(new Set(radios.map((r) => r.name)).size).toBe(1);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('stacked with 44 px rows on the phone', async () => {
    stubWide(false);
    const { container } = render(<Harness onChange={() => {}} />);
    const group = screen.getByRole('radiogroup', { name: 'Show' });
    // Mobile-first classes: a column below md, a row from md.
    expect(group.className).toMatch(/(^| )flex-col( |$)/);
    expect(group.className).toContain('md:flex-row');
    for (const r of screen.getAllByRole('radio') as HTMLInputElement[]) {
      expect(r.labels?.[0]?.className).toContain('min-h-11');
    }
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
