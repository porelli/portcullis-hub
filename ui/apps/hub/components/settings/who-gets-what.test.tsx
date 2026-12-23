import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { OptionPreview, PersonPreview } from '@portcullis/api';
import { WhoGetsWhat } from './who-gets-what';
import { sambaPanel } from '../../test/fixtures/settings';
import { renderEditor, serveEditors } from '../../test/editor-render';
import { AXE_RULES } from '../../test/test-render';

afterEach(() => {
  cleanup();
});

const GiB = 2 ** 30;
const quota = sambaPanel.options.find((o) => o.key === 'quota')!;
const person = (user: string, display: string, reason: PersonPreview['reason']): PersonPreview => ({ user, display, reason });
const def = { source: 'default', rule: 'priority' } as const;
const nine: OptionPreview = {
  changes: 2,
  no_access: { guests: 2 },
  people: [
    person('lea', '200 GB', { source: 'group', group: 'family_adults', rule: 'priority' }),
    person('marco', '200 GB', { source: 'group', group: 'family_adults', rule: 'priority', others: [{ group: 'family_kids', value: 50 * GiB }] }),
    person('tom', '50 GB', { source: 'group', group: 'family_kids', rule: 'priority' }),
    person('anna', '10 GiB', def),
    person('ben', '10 GiB', def),
    person('carla', '10 GiB', def),
    person('dino', '10 GiB', def),
    person('eva', '10 GiB', def),
    person('finn', '10 GiB', def),
  ],
};

const lines = (c: HTMLElement) =>
  Array.from(c.querySelectorAll('[data-who-list] li')).map((li) =>
    Array.from(li.children).map((x) => x.textContent),
  );

describe('<WhoGetsWhat>', () => {
  it('who gets what pages and searches', async () => {
    serveEditors();
    const { container } = renderEditor(<WhoGetsWhat o={quota} pop={{ count: 9 }} op={nine} name="Samba · Home" />);
    const box = await screen.findByText('Who gets what');
    expect(box.closest('[data-who]')).toHaveAttribute('data-who', 'quota');
    expect(box.parentElement).toHaveTextContent('Who gets what · 9 people');
    expect(container.querySelector('[data-who-list="quota"]')).toBeTruthy();
    expect(lines(container)).toEqual([
      ['lea', '200 GB', 'from family_adults'],
      ['marco', '200 GB', 'from family_adults (also in family_kids)'],
      ['tom', '50 GB', 'from family_kids'],
    ]);
    // Group names link to the group's page on people.<domain>, in a new tab.
    const kids = screen.getAllByRole('link', { name: 'family_kids' })[0]!;
    expect(kids).toHaveAttribute('target', '_blank');
    expect(kids.getAttribute('href')).toMatch(/#groups\/family_kids$/);
    const prev = container.querySelector<HTMLButtonElement>('[data-action="who-prev"]')!;
    const next = container.querySelector<HTMLButtonElement>('[data-action="who-next"]')!;
    expect(prev).toHaveTextContent('Previous');
    expect(next).toHaveTextContent('Next');
    expect(prev).toBeDisabled();
    expect(container).toHaveTextContent('1–3 of 9');
    expect(container).toHaveTextContent('⚠ 2 members of guests have no access to Samba · Home and get nothing.');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    await userEvent.click(next);
    expect(container).toHaveTextContent('4–6 of 9');
    expect(lines(container).map((l) => l[0])).toEqual(['anna', 'ben', 'carla']);
    await userEvent.click(next);
    expect(container).toHaveTextContent('7–9 of 9');
    expect(next).toBeDisabled();
    await userEvent.click(prev);
    expect(container).toHaveTextContent('4–6 of 9');

    // The search: user, value or why; it goes back to the first page.
    const search = container.querySelector<HTMLInputElement>('[data-who-search][data-key="quota"]')!;
    expect(search).toHaveAccessibleName('Search people');
    await userEvent.type(search, 'kids');
    expect(lines(container).map((l) => l[0])).toEqual(['marco', 'tom']);
    expect(container.querySelector('[data-action="who-next"]')).toBeNull();
    await userEvent.clear(search);
    await userEvent.type(search, 'zzz');
    expect(container).toHaveTextContent('Nobody matches.');
    expect(lines(container)).toEqual([]);
  });

  it("the old notes: no preview yet, a preview error, nobody's population", async () => {
    serveEditors();
    renderEditor(<WhoGetsWhat o={quota} pop={{ count: 9 }} name="S" />);
    expect(await screen.findByText('Loading the preview…')).toBeTruthy();
    cleanup();
    renderEditor(<WhoGetsWhat o={quota} pop={{ count: 9 }} previewError="bad" name="S" />);
    expect(await screen.findByText('No preview: fix the error above.')).toBeTruthy();
    cleanup();
    const { container } = renderEditor(<WhoGetsWhat o={quota} pop={{ count: 0, why: 'Users & Groups is unavailable' }} op={nine} name="S" />);
    expect(await screen.findByText('Nobody gets a per-person value: Users & Groups is unavailable.')).toBeTruthy();
    expect(lines(container)).toEqual([]);
  });
});
