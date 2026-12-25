/**
 * Plan 7c Task 5: <PlanView> (the old planHtml, the mockup's plan_body):
 * the lines as text nodes, the partial note, the uses table and the
 * downtime words.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { NO_DOWNTIME, PARTIAL_NOTE, PlanView } from './plan-view';
import { assignPlan } from './test-helpers';

afterEach(() => cleanup());

describe('<PlanView>', () => {
  it('lines as text, partial note, uses and downtime words', async () => {
    stubWide(true);
    const plan = assignPlan({
      lines: [...assignPlan().lines, 'A line with <b>tags</b> and *care* stays text.'],
      warnings: ['`immich` keeps its own copy.'],
    });
    const { container } = render(<PlanView plan={plan} />);
    const items = [...container.querySelectorAll('li')].map((li) => li.textContent);
    expect(items[0]).toBe('1,284 entries under /srv/photos get group 60001, setgid on folders and a default ACL.');
    expect(items[1]).toBe('Mealie is added read-only on subfolder recipes.');
    // `code` is a <Mono>, *em* an <em>, and markup the characters it is.
    const lines = container.querySelector('ul')!;
    expect([...lines.querySelectorAll('code')].map((c) => c.textContent)).toEqual(['/srv/photos', 'recipes']);
    expect(lines.querySelector('b')).toBeNull();
    expect(lines.querySelector('em')!.textContent).toBe('care');
    expect(items[2]).toBe('A line with <b>tags</b> and care stays text.');
    expect(container.textContent).toContain('immich keeps its own copy.');
    expect(container.textContent).not.toContain(PARTIAL_NOTE);

    // The uses table: App, Setting, Subfolder, Access (undeclared in words), Change.
    const table = container.querySelector('table')!;
    expect([...table.querySelectorAll('th')].map((t) => t.textContent)).toEqual(['App', 'Setting', 'Subfolder', 'Access', 'Change']);
    const rows = [...table.querySelectorAll('tbody tr')].map((r) => [...r.querySelectorAll('td')].map((c) => c.textContent));
    expect(rows).toEqual([
      ['immich', 'Library', '—', 'read/write', 'kept'],
      ['nextcloud-family', 'External storage', 'phones', 'read-only', 'kept'],
      ['mealie', 'Images', 'recipes', 'read-only undeclared', 'added'],
    ]);
    const down = container.querySelector('[data-fd-downtime]')!;
    expect(down.textContent).toBe('Downtime: immich, mealie stopped for about 40 s, then started.');
    expect([...down.querySelectorAll('code')].map((c) => c.textContent)).toEqual(['immich', 'mealie']);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Partial, no restarts, a removed use; below md the table stacks.
    cleanup();
    stubWide(false);
    const p2 = assignPlan({
      disk: { ...assignPlan().disk!, partial: true },
      restarts: [],
      uses: [{ ...assignPlan().uses[0]!, change: 'remove' }],
    });
    const r2 = render(<PlanView plan={p2} />);
    expect(r2.container.textContent).toContain(PARTIAL_NOTE);
    expect(PARTIAL_NOTE).toBe('The scan was partial: the counts are at least these.');
    expect(r2.container.querySelector('[data-fd-downtime]')!.textContent).toBe(NO_DOWNTIME);
    expect(NO_DOWNTIME).toBe('No app is stopped.');
    expect(r2.container.querySelector('table')).toBeNull();
    const card = r2.container.querySelector('[data-fd-plan-use="immich/library"]') as HTMLElement;
    expect(card).not.toBeNull();
    expect(within(card).getByText('removed')).toBeTruthy();
    expect((await axe(r2.container, AXE_RULES)).violations).toEqual([]);
  });
});
