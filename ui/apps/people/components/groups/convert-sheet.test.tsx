/**
 * Plan 9c Task 7: Make rule-based… (the old openConvert / convertReview /
 * convertApply): review, untick, apply with the preview echoed; a 409
 * reviews again and keeps the ticks (Review Focus 3).
 */
import { describe, it, expect, afterEach, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { json } from '../../../../packages/ui/test/session-fixture';
import { AXE, renderSetup, serveSetup, stubWide } from '../../test/setup-harness';
import { groupsDirectory } from '../../test/groups-data';
import { LiveGroup, pageRoutes } from '../../test/groups-kit';
import { STALE_NOTE } from './convert-sheet';

vi.mock('next/navigation', () => ({
  usePathname: () => '/groups/',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

beforeAll(() => {
  process.env.__NEXT_TRAILING_SLASH = '1';
});
afterAll(() => {
  delete process.env.__NEXT_TRAILING_SLASH;
});
beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const q = (sel: string) => document.querySelector(sel) as HTMLElement;
const EXPR = { op: 'in', field: 'team', values: ['family'] };
const PREVIEW = {
  matching: ['bob', 'erin', 'gina'],
  kept_as_exception: ['dana'],
  joining: ['gina'],
  expiry_dropped: ['erin'],
};
const PREVIEW2 = { ...PREVIEW, kept_as_exception: ['dana', 'kim'] };

async function writeRule() {
  await userEvent.click(q('[data-act="convert-open"]'));
  const sheet = await screen.findByRole('dialog', { name: 'Make family rule-based' });
  expect(sheet).toHaveTextContent('Write the rule, review who joins and who stays, then apply');
  await userEvent.selectOptions(q('[data-re="field"][data-path="0"]'), 'team');
  await userEvent.selectOptions(q('[data-re="op"][data-path="0"]'), 'in');
  await userEvent.click(q('[data-re="inval"][data-path="0"][value="family"]'));
  return sheet;
}

const routes = (convert: () => Response, previews: unknown[] = [PREVIEW]) => {
  let n = 0;
  return pageRoutes('family', {
    'POST /api/directory/rules/preview': () =>
      json({ text: 'team in ("family")', expr: EXPR, users: PREVIEW.matching }),
    'POST /api/directory/groups/family/convert-preview': () => json(previews[Math.min(n++, previews.length - 1)]),
    'POST /api/directory/groups/family/convert': convert,
  });
};

describe('ConvertSheet', () => {
  it('review, untick, apply', async () => {
    const s = serveSetup(
      routes(() => json({ applied: true, status: 'saved' })),
      { view: () => groupsDirectory() }
    );
    const r = renderSetup(<LiveGroup name="family" />);
    await screen.findByRole('heading', { level: 1 });
    const sheet = await writeRule();
    await waitFor(() => expect(sheet.querySelector('.pd-re-preview')).toHaveTextContent('Matches 3 people'));
    await userEvent.click(q('[data-act="convert-review"]'));
    const review = await waitFor(() => {
      const el = sheet.querySelector('.pd-convert-review');
      if (!el) throw new Error('no review');
      return el as HTMLElement;
    });
    expect(review).toHaveTextContent('team in ("family")');
    expect(within(review).getByRole('heading', { name: 'Matching the rule (3)' })).toBeInTheDocument();
    expect(within(review).getByRole('heading', { name: 'Current members who don’t match (1)' })).toBeInTheDocument();
    expect(within(review).getByRole('heading', { name: 'Joining (1)' })).toBeInTheDocument();
    expect(within(review).getByRole('heading', { name: 'Membership end dates dropped (1)' })).toBeInTheDocument();
    expect(review).toHaveTextContent(
      'Ticked people stay, added by hand (reason: member before the rule). Untick whoever should go.'
    );
    const dana = review.querySelector('input[name="cv-keep"][value="dana"]') as HTMLInputElement;
    expect(dana.checked).toBe(true);
    expect((await axe(r.container.ownerDocument.body, AXE)).violations).toEqual([]);
    await userEvent.click(dana);
    await userEvent.click(q('[data-act="convert-apply"]'));
    await screen.findByText('family is now rule-based');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const w = s.writes().filter((x) => x.path.endsWith('/convert-preview') || x.path.endsWith('/convert'));
    expect(w.map((x) => x.body)).toEqual([{ expr: EXPR }, { expr: EXPR, keep: [], preview: PREVIEW }]);
  });

  it('a 409 reviews again and keeps the ticks', async () => {
    let applies = 0;
    const s = serveSetup(
      routes(
        () => (applies++ ? json({ applied: true }) : json({ error: 'the group changed: review again' }, 409)),
        [PREVIEW, PREVIEW2]
      ),
      { view: () => groupsDirectory() }
    );
    renderSetup(<LiveGroup name="family" />);
    await screen.findByRole('heading', { level: 1 });
    const sheet = await writeRule();
    await waitFor(() => expect(q('[data-act="convert-review"]')).toBeEnabled());
    await userEvent.click(q('[data-act="convert-review"]'));
    await waitFor(() => expect(sheet.querySelector('input[value="dana"]')).not.toBeNull());
    await userEvent.click(sheet.querySelector('input[value="dana"]') as HTMLElement);
    await userEvent.click(q('[data-act="convert-apply"]'));
    // Reviewed again, inside the sheet, nothing applied yet.
    expect(await within(sheet).findByText(STALE_NOTE)).toBeInTheDocument();
    expect((sheet.querySelector('input[value="dana"]') as HTMLInputElement).checked).toBe(false);
    expect((sheet.querySelector('input[value="kim"]') as HTMLInputElement).checked).toBe(true);
    expect(applies).toBe(1);
    await userEvent.click(q('[data-act="convert-apply"]'));
    await screen.findByText('family is now rule-based');
    const applied = s.writes().filter((x) => x.path.endsWith('/convert'));
    expect(applied.map((x) => x.body)).toEqual([
      { expr: EXPR, keep: [], preview: PREVIEW },
      { expr: EXPR, keep: ['kim'], preview: PREVIEW2 },
    ]);
  });
});
