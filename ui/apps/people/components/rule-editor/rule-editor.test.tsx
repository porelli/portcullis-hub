/**
 * Plan 9c Task 7: the rule editor (the old RuleEditor): every block
 * control and its data-re hook, the toggle through the preview route,
 * text suggestions at the caret, the error's underlined span, and the
 * 300 ms preview with stale answers dropped.
 */
import { describe, it, expect, afterEach, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { json } from '../../../../packages/ui/test/session-fixture';
import { AXE, renderSetup, serveSetup, stubWide } from '../../test/setup-harness';
import { FIELDS } from '../../test/people-data';
import { RuleEditor, type RuleEditorState } from './rule-editor';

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
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const RULE = {
  text: 'city = "Milan" or (team in ("family") or manager reports-to "bob")',
  expr: {
    op: 'any',
    items: [
      { op: 'is', field: 'city', values: ['Milan'] },
      {
        op: 'any',
        items: [
          { op: 'in', field: 'team', values: ['family'] },
          { op: 'reports_to', field: 'manager', values: ['bob'] },
        ],
      },
    ],
  },
};
const USERS = ['alice', 'bob', 'bobby'];
const q = (sel: string) => document.querySelector(sel) as HTMLElement;
const previewRoute = (answer: (body: Record<string, unknown>) => Response | Promise<Response>) => ({
  'POST /api/directory/rules/preview': async (req: Request) => answer((await req.json()) as Record<string, unknown>),
});
const ok = (users: string[], text = RULE.text, expr: unknown = RULE.expr) => json({ text, expr, users });
/** The session is read before anything renders. */
const ready = () => waitFor(() => expect(q('.pd-re')).not.toBeNull());

describe('RuleEditor', () => {
  it('blocks: every control and its data-re', async () => {
    serveSetup(previewRoute(() => ok(['alice', 'bob'])));
    const states: RuleEditorState[] = [];
    const r = renderSetup(
      <RuleEditor initial={RULE} fields={FIELDS} usernames={USERS} onState={(s) => states.push(s)} />
    );
    await ready();
    expect(q('[data-re="toggle"]')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('Rule blocks')).toBeInTheDocument();
    expect(q('[data-re="gop"][data-path=""]')).toHaveValue('any');
    expect(q('[data-re="gop"][data-path="1"]')).toHaveValue('any');
    expect(q('[data-re="remove"][data-path="1"]')).toHaveAttribute('aria-label', 'Remove this group');
    expect(q('[data-re="remove"][data-path=""]')).toBeNull();
    expect(q('[data-re="add-cond"][data-path=""]')).toHaveTextContent('+ condition');
    expect(q('[data-re="add-group"][data-path=""]')).toHaveTextContent('+ group');
    expect(q('[data-re="not"][data-path="0"]')).toHaveAttribute('aria-pressed', 'false');
    expect(q('[data-re="not"][data-path="0"]')).toHaveAttribute('title', 'Negate (NOT)');
    expect(q('[data-re="field"][data-path="0"]')).toHaveAttribute('aria-label', 'Field');
    expect(q('[data-re="op"][data-path="0"]')).toHaveAttribute('aria-label', 'Comparison');
    // A list field: is → a select of its values; in → checkboxes.
    expect(q('[data-re="val"][data-path="0"]').tagName).toBe('SELECT');
    expect(q('[data-re="val"][data-path="0"]')).toHaveValue('Milan');
    expect(document.querySelectorAll('[data-re="inval"][data-path="1.0"]')).toHaveLength(3);
    // A person field: a text input; reports_to only offered on it.
    expect(q('[data-re="val"][data-path="1.1"]')).toHaveValue('bob');
    const ops = Array.from(q('[data-re="op"][data-path="0"]').querySelectorAll('option')).map((o) => o.value);
    expect(ops).toEqual(['is', 'is_not', 'in', 'empty']);
    expect(q('.pd-re-cond[data-path="1.1"]')).not.toBeNull();
    expect(q('.pd-re-group[data-path="1"]')).not.toBeNull();
    expect((await axe(r.container, AXE)).violations).toEqual([]);

    // Edits: tick guests, negate, add a condition, a text field's in with values.
    await userEvent.click(q('[data-re="inval"][data-path="1.0"][value="guests"]'));
    await userEvent.click(q('[data-re="not"][data-path="0"]'));
    expect(q('[data-re="not"][data-path="0"]')).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(q('[data-re="add-cond"][data-path=""]'));
    await userEvent.selectOptions(q('[data-re="op"][data-path="2"]'), 'reports_to');
    await userEvent.type(q('[data-re="val"][data-path="2"]'), 'alice');
    await userEvent.selectOptions(q('[data-re="field"][data-path="2"]'), 'manager');
    await userEvent.type(q('[data-re="val"][data-path="2"]'), 'bob');
    await userEvent.selectOptions(q('[data-re="op"][data-path="2"]'), 'in');
    await userEvent.type(q('[data-re="val"][data-path="2"][data-i="0"]'), 'x');
    await userEvent.click(q('[data-re="add-val"][data-path="2"]'));
    await userEvent.type(q('[data-re="val"][data-path="2"][data-i="1"]'), 'y');
    await userEvent.click(q('[data-re="del-val"][data-path="2"][data-i="0"]'));
    await userEvent.click(q('[data-re="add-group"][data-path=""]'));
    await userEvent.click(q('[data-re="remove"][data-path="3"]'));
    await userEvent.selectOptions(q('[data-re="gop"][data-path=""]'), 'all');
    const last = states[states.length - 1]!;
    expect(last.problem).toBe('');
    expect(last.body).toEqual({
      expr: {
        op: 'all',
        items: [
          { op: 'is', not: true, field: 'city', values: ['Milan'] },
          {
            op: 'any',
            items: [
              { op: 'in', field: 'team', values: ['family', 'guests'] },
              { op: 'reports_to', field: 'manager', values: ['bob'] },
            ],
          },
          { op: 'in', field: 'manager', values: ['y'] },
        ],
      },
    });
  });

  it('toggle converts through the preview route; a parse error stays in text', async () => {
    const bodies: Record<string, unknown>[] = [];
    let fail = false;
    serveSetup(
      previewRoute((b) => {
        bodies.push(b);
        if (fail) return json({ error: 'unterminated string', column: 9, end: 13 }, 400);
        return ok(['alice']);
      })
    );
    renderSetup(<RuleEditor initial={RULE} fields={FIELDS} usernames={USERS} />);
    await ready();
    await userEvent.click(q('[data-re="toggle"]'));
    const ta = (await screen.findByRole('textbox', { name: 'Rule' })) as HTMLTextAreaElement;
    expect(ta).toHaveAttribute('data-re', 'text');
    expect(ta).toHaveAttribute('spellcheck', 'false');
    expect(ta.value).toBe(RULE.text);
    expect(q('[data-re="toggle"]')).toHaveAttribute('aria-pressed', 'true');
    expect(q('[data-re="toggle"]')).toHaveTextContent('Show as blocks');
    expect(bodies[bodies.length - 1]).toEqual({ expr: RULE.expr });
    fail = true;
    await userEvent.clear(ta);
    await userEvent.type(ta, 'city = "Mil');
    await userEvent.click(q('[data-re="toggle"]'));
    await waitFor(() =>
      expect(q('.pd-re-error')).toHaveTextContent('Can’t switch until the rule parses: unterminated string')
    );
    expect(screen.getByRole('textbox', { name: 'Rule' })).toBeInTheDocument();
    expect(q('[data-re="toggle"]')).toHaveAttribute('aria-pressed', 'true');
    // The caret goes to the error's column.
    expect(document.activeElement).toBe(ta);
    expect(ta.selectionStart).toBe(8);
    // Back to blocks once it parses: the expr the route answers.
    fail = false;
    await userEvent.type(ta, 'an"');
    await userEvent.click(q('[data-re="toggle"]'));
    await waitFor(() => expect(q('[data-re="gop"][data-path=""]')).not.toBeNull());
    expect(bodies[bodies.length - 1]).toEqual({ rule: 'city = "Milan"' });
  });

  it('text: suggestions insert at the caret', async () => {
    serveSetup(previewRoute(() => ok([])));
    renderSetup(<RuleEditor initial={{ text: '', expr: null }} fields={FIELDS} usernames={USERS} />);
    await ready();
    await userEvent.type(q('[data-re="val"][data-path="0"]'), 'x');
    await userEvent.click(q('[data-re="toggle"]'));
    await waitFor(() => expect(q('[data-re="text"]')).not.toBeNull());
    const ta = q('[data-re="text"]') as HTMLTextAreaElement;
    await userEvent.clear(ta);
    await userEvent.type(ta, 'team in ("family", "gue');
    const chip = await waitFor(() => {
      const c = q('[data-re="sug"]');
      if (!c) throw new Error('no chip');
      return c;
    });
    expect(chip).toHaveAttribute('data-from', 'gue');
    expect(chip).toHaveAttribute('data-text', 'guests"');
    await userEvent.click(chip);
    expect(ta.value).toBe('team in ("family", "guests"');
    expect(ta.selectionStart).toBe(ta.value.length);
    await userEvent.type(ta, ') and ci');
    await userEvent.click(await screen.findByRole('button', { name: 'city' }));
    expect(ta.value).toBe('team in ("family", "guests") and city ');
  });

  it('a late preview error never replaces the switch refusal', async () => {
    // The 300 ms preview and the toggle both check the same text; the
    // preview's answer landing second must not drop "Can’t switch…".
    const parseError = () => json({ error: 'unterminated string', column: 9, end: 13 }, 400);
    let held: (() => void) | null = null;
    let ruleCalls = 0;
    serveSetup(
      previewRoute(async (b) => {
        if (!('rule' in b)) return ok(['alice']);
        if (++ruleCalls === 1) await new Promise<void>((r) => (held = r));
        return parseError();
      })
    );
    renderSetup(<RuleEditor initial={RULE} fields={FIELDS} usernames={USERS} />);
    await ready();
    await userEvent.click(q('[data-re="toggle"]'));
    const ta = (await screen.findByRole('textbox', { name: 'Rule' })) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: 'city = "Mil' } });
    // The preview's request is in flight (held); then the toggle's answers first.
    await waitFor(() => expect(held).not.toBeNull());
    await userEvent.click(q('[data-re="toggle"]'));
    await waitFor(() =>
      expect(q('.pd-re-error')).toHaveTextContent('Can’t switch until the rule parses: unterminated string')
    );
    await act(async () => {
      held!();
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(ruleCalls).toBe(2);
    expect(q('.pd-re-error')).toHaveTextContent('Can’t switch until the rule parses: unterminated string');
  });

  it('the error underlines its span', async () => {
    const text = 'city is "Milan" or team in ("family", "gue';
    serveSetup(
      previewRoute((b) =>
        'rule' in b ? json({ error: 'unterminated string', column: 39, end: 43 }, 400) : ok([], 'manager = "x"')
      )
    );
    const states: RuleEditorState[] = [];
    renderSetup(
      <RuleEditor initial={{ text, expr: null }} fields={FIELDS} usernames={USERS} onState={(s) => states.push(s)} />
    );
    await ready();
    // To text mode (the blocks' empty condition is incomplete: the switch refuses), then the text.
    await userEvent.type(q('[data-re="val"][data-path="0"]'), 'x');
    await userEvent.click(q('[data-re="toggle"]'));
    await waitFor(() => expect(q('[data-re="text"]')).not.toBeNull());
    const ta = q('[data-re="text"]') as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: text } });
    const mark = await waitFor(() => {
      const m = q('.pd-re-error mark');
      if (!m) throw new Error('no mark');
      return m;
    });
    expect(mark.textContent).toBe('"gue');
    expect(q('.pd-re-error')).toHaveAttribute('role', 'alert');
    expect(q('.pd-re-error pre')!.textContent).toBe(`${text}\n${' '.repeat(38)}^ col 39: unterminated string`);
    expect(ta).toHaveAttribute('aria-invalid', 'true');
    expect(states[states.length - 1]?.hasError).toBe(true);
  });

  it('preview after 300 ms, stale answers dropped', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const calls: string[] = [];
    let release: (() => void) | null = null;
    serveSetup(
      previewRoute(async (b) => {
        const v = String(((b.expr as { values?: string[] }).values || [])[0]);
        calls.push(v);
        if (v === 'Lyon') await new Promise<void>((r) => (release = r));
        return ok(v === 'Lyon' ? ['old'] : ['alice', 'bob']);
      }) as never
    );
    renderSetup(
      <RuleEditor
        initial={{ text: '', expr: { op: 'is', field: 'city', values: ['Milan'] } }}
        fields={FIELDS}
        usernames={USERS}
      />
    );
    // Two quick edits → one request (for the second).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });
    expect(calls).toEqual(['Milan']);
    await waitFor(() => expect(q('.pd-re-preview')).toHaveTextContent('Matches 2 people (live): alice, bob'));
    fireEvent.change(q('[data-re="val"][data-path="0"]'), { target: { value: 'Oslo' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    fireEvent.change(q('[data-re="val"][data-path="0"]'), { target: { value: 'Lyon' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });
    expect(calls).toEqual(['Milan', 'Lyon']);
    expect(q('.pd-re-preview')).toHaveTextContent('Checking…');
    // A newer edit while Lyon's answer is in flight: Lyon's answer is dropped.
    fireEvent.change(q('[data-re="val"][data-path="0"]'), { target: { value: 'Milan' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });
    await waitFor(() => expect(q('.pd-re-preview')).toHaveTextContent('Matches 2 people'));
    await act(async () => {
      release?.();
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(q('.pd-re-preview')).toHaveTextContent('Matches 2 people (live): alice, bob');
    expect(q('.pd-re-preview')).not.toHaveTextContent('old');
    // Incomplete: no request.
    fireEvent.change(q('[data-re="val"][data-path="0"]'), { target: { value: '' } });
    expect(q('.pd-re-preview')).toHaveTextContent('Incomplete rule: the condition on city has no value.');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(calls).toEqual(['Milan', 'Lyon', 'Milan']);
  });

  it('a failed check says so and never blocks Save', async () => {
    let fail = true;
    serveSetup(
      previewRoute(() =>
        fail
          ? new Response('directory temporarily unavailable\n', {
              status: 503,
              headers: { 'Content-Type': 'text/plain' },
            })
          : ok(['alice'])
      ) as never
    );
    const states: RuleEditorState[] = [];
    renderSetup(
      <RuleEditor
        initial={{ text: '', expr: { op: 'is', field: 'city', values: ['Milan'] } }}
        fields={FIELDS}
        usernames={USERS}
        onState={(s) => states.push(s)}
      />
    );
    await waitFor(() =>
      expect(q('.pd-re-preview')).toHaveTextContent('Can’t check who matches: directory temporarily unavailable')
    );
    expect(q('.pd-re-error')).toBeEmptyDOMElement();
    expect(states.at(-1)?.hasError).toBe(false);
    fail = false;
    fireEvent.change(q('[data-re="val"][data-path="0"]'), { target: { value: 'Lyon' } });
    await waitFor(() => expect(q('.pd-re-preview')).toHaveTextContent('Matches 1 person'));
    expect(states.at(-1)?.hasError).toBe(false);
  });
});
