/**
 * Plan 9c Task 7: Edit rule… (the old openRuleEditor / saveRule): Save
 * rule stays off while the rule is incomplete or in error, a 400 returns
 * to the editor with the sheet open, success closes it.
 */
import { describe, it, expect, afterEach, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { json } from '../../../../packages/ui/test/session-fixture';
import { AXE, IMPERSONATING_SESSION, renderSetup, serveSetup, stubWide } from '../../test/setup-harness';
import { NEXTCLOUD, NEXTCLOUD_GROUP, groupsDirectory } from '../../test/groups-data';
import { LiveGroup, pageRoutes } from '../../test/groups-kit';
import { fieldsLine } from './rule-sheet';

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
const save = () => q('[data-act="rule-save"]') as HTMLButtonElement;
const preview = () =>
  json({ text: NEXTCLOUD_GROUP.rule!.text, expr: NEXTCLOUD_GROUP.rule!.expr, users: ['alice', 'bob'] });

describe('RuleSheet', () => {
  it('Save rule off while incomplete or in error; a 400 returns to the editor; success closes', async () => {
    let putStatus = 400;
    const s = serveSetup(
      pageRoutes(NEXTCLOUD, {
        'POST /api/directory/rules/preview': preview,
        [`PUT /api/directory/groups/${NEXTCLOUD}/rule`]: () =>
          putStatus === 400
            ? json({ error: 'unknown field "ofice"', column: 1, end: 6 }, 400)
            : json({ applied: true }),
      }),
      { view: () => groupsDirectory() }
    );
    const r = renderSetup(<LiveGroup name={NEXTCLOUD} />);
    await screen.findByRole('heading', { level: 1 });
    await userEvent.click(q('[data-act="rule-open"]'));
    const sheet = await screen.findByRole('dialog', { name: `Rule of ${NEXTCLOUD}` });
    expect(sheet).toHaveTextContent(
      'Who is in the group: people who match, plus those added by hand, minus those kept out'
    );
    expect(sheet).toHaveTextContent(
      'Fields: manager (person), city, team. This group grants no extra rights, so any field may be used.'
    );
    await waitFor(() =>
      expect(sheet.querySelector('.pd-re-preview')).toHaveTextContent('Matches 2 people (live): alice, bob')
    );
    expect(save()).toBeEnabled();
    expect((await axe(r.container.ownerDocument.body, AXE)).violations).toEqual([]);

    // Incomplete: off.
    fireEvent.change(q('[data-re="val"][data-path="0"]'), { target: { value: '' } });
    expect(save()).toBeDisabled();
    expect(sheet.querySelector('.pd-re-preview')).toHaveTextContent('Incomplete rule');
    fireEvent.change(q('[data-re="val"][data-path="0"]'), { target: { value: 'Oslo' } });
    expect(save()).toBeEnabled();

    // A 400: back in the editor, the sheet open, Save off until an edit.
    await userEvent.click(save());
    await waitFor(() => expect(sheet.querySelector('.pd-re-error')).toHaveTextContent('unknown field "ofice"'));
    expect(screen.getByRole('dialog', { name: `Rule of ${NEXTCLOUD}` })).toBeInTheDocument();
    await waitFor(() => expect(save()).toBeDisabled());
    fireEvent.change(q('[data-re="val"][data-path="0"]'), { target: { value: 'Milan' } });
    await waitFor(() => expect(save()).toBeEnabled());

    putStatus = 200;
    await userEvent.click(save());
    await screen.findByText(`Rule of ${NEXTCLOUD} saved`);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const puts = s.writes().filter((w) => w.method === 'PUT');
    expect(puts).toHaveLength(2);
    expect(puts[1]!.body).toEqual({
      expr: {
        op: 'any',
        items: [
          { op: 'is', field: 'city', values: ['Milan'] },
          { op: 'in', field: 'team', values: ['family'] },
        ],
      },
    });
  });

  it('the fields line; impersonation disables the actions', async () => {
    const g = { ...NEXTCLOUD_GROUP, guarding: true };
    const f = [
      { name: 'city', kind: 'list' },
      { name: 'manager', kind: 'person' },
      { name: 'office', kind: 'text', admin_only: true },
    ];
    expect(fieldsLine(g, f)).toBe(
      'Fields: city, manager (person), office (admin-only). Its rule may use only admin-only fields.'
    );
    expect(fieldsLine({ ...g, allow_any_field: true }, f)).toMatch(/is on, so any field may be used\.$/);

    serveSetup(pageRoutes(NEXTCLOUD), { session: IMPERSONATING_SESSION(), view: () => groupsDirectory() });
    renderSetup(<LiveGroup name={NEXTCLOUD} />);
    await screen.findByRole('heading', { level: 1 });
    for (const a of ['rule-open', 'make-manual']) {
      expect(q(`[data-act="${a}"]`)).toBeDisabled();
      expect(q(`[data-act="${a}"]`)).toHaveAttribute('title', READ_ONLY_REASON);
    }
    cleanup();
    serveSetup(pageRoutes('family'), { session: IMPERSONATING_SESSION(), view: () => groupsDirectory() });
    renderSetup(<LiveGroup name="family" />);
    await screen.findByRole('heading', { level: 1 });
    expect(q('[data-act="convert-open"]')).toBeDisabled();
    void within;
  });
});
