/**
 * Plan 9f Task 3: a resolved value (web/myapps.js card()'s value rows).
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { ValueRow } from './value-row';
import { AXE_RULES, value } from './test-fixtures';

afterEach(cleanup);

const row = (v: Parameters<typeof ValueRow>[0]['v']) =>
  render(
    <dl>
      <ValueRow v={v} />
    </dl>
  ).container;

describe('<ValueRow>', () => {
  it('value, where it comes from, when it applies, fail-closed in words', async () => {
    const c = row(value());
    const r = c.querySelector<HTMLElement>('[data-ma-key="quota"]')!;
    expect(r.querySelector('dt')!.textContent).toBe('Quota');
    expect(r.querySelector('b')!.textContent).toBe('50 GB');
    expect(r.textContent).toContain(' · from family');
    expect(r.textContent).toContain('a change applies at once');
    expect(r.textContent).not.toContain('fail-closed');
    expect((await axe(c, AXE_RULES)).violations).toEqual([]);
    cleanup();

    const f = row(
      value({
        key: 'recipes',
        label: 'Can manage recipes',
        value: 'no',
        applies: 'next_sign_in',
        reason: { source: 'fail-closed' },
      })
    );
    expect(f.textContent).toContain('fail-closed');
    expect(f.textContent).toContain("the most restrictive value: your groups' settings could not be combined safely");
    expect(f.textContent).toContain('a change applies at your next sign-in');
    cleanup();

    const d = row(value({ applies: 'odd', reason: { source: 'default' } }));
    expect(d.textContent).toBe('Quota50 GB · everyone with access');
    cleanup();

    const unknown = row(value({ label: '', key: 'k', reason: { source: 'mystery' } }));
    expect(unknown.querySelector('dt')!.textContent).toBe('k');
    expect(unknown.textContent).not.toContain('·');
  });
});
