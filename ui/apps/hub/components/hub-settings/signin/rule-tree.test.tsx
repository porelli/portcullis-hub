/**
 * Plan 7a Task 5: the template editor's visual rule tree (the old
 * groupHtml / leafHtml / editTree, web/signin.js), ported from
 * webui_signin_test.go's TestSignInGreyedOut and the UI halves of
 * TestSignInEditorDepthLimit, TestSignInEditorItemLimit and
 * TestSignInEditorRoundTrip (Task 2's review, C1): pinned through the
 * rendered tree, not only editRule.
 */
import * as React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { RuleNode, TemplatePreview } from '@portcullis/api';
import { RuleTree } from './rule-tree';
import { AXE_RULES } from '../../../test/test-render';
import { marksFor, type Group } from '../../../lib/hub-settings/signin/rule';

afterEach(cleanup);

/** The spec's example: ((password AND YubiKey touch) OR (YubiKey AND passkey)) AND certificate. */
const NESTED: RuleNode = {
  op: 'all',
  items: [
    {
      op: 'any',
      items: [
        { op: 'all', items: ['password', 'security_key'] },
        { op: 'all', items: ['family:yubikey', 'family:passkey'] },
      ],
    },
    'family:certificate',
  ],
};

/** internal/signin/builtin.go's five rules and the old round-trip test's shapes. */
const SHAPES: RuleNode[] = [
  { op: 'any', items: ['family:passkey', 'family:certificate', 'password'] },
  { op: 'any', items: ['family:passkey', 'family:certificate'] },
  { op: 'any', items: ['security_key', 'yubikey_cert'] },
  { op: 'all', items: ['yubikey_cert', 'security_key'] },
  { op: 'all', items: ['password', 'totp'] },
  {
    op: 'any',
    items: [{ op: 'all', items: ['password', { op: 'any', items: ['passkey_synced', 'passkey_device'] }] }, 'security_key'],
  },
  NESTED,
];

const EIGHT: RuleNode = {
  op: 'any',
  items: [
    'password',
    'passkey_synced',
    'passkey_device',
    'security_key',
    'yubikey_cert',
    'family:yubikey',
    'family:passkey',
    { op: 'all', items: ['password'] },
  ],
};

const preview = (over: Partial<TemplatePreview>): TemplatePreview => ({
  sentence: 's',
  score: { tenths: 0, reason: '' },
  affected: [],
  unusable: [],
  groups: [],
  code_only: [],
  ...over,
});

/** The old ruleFromEditor: the rendered nodes (document order, by depth) back into a rule. */
function ruleFromTree(root: Element): RuleNode | null {
  const stack: { op: string; items: RuleNode[] }[] = [];
  let top: RuleNode | null = null;
  for (const el of root.querySelectorAll<HTMLElement>('[data-signin-node]')) {
    const d = Number(el.dataset.depth);
    const node: RuleNode =
      el.dataset.op !== undefined ? ({ op: el.dataset.op, items: [] } as RuleNode) : (el.dataset.leaf as string);
    if (d === 1) top = node;
    else stack[d - 1]!.items.push(node);
    if (typeof node !== 'string') {
      stack[d] = node as { op: string; items: RuleNode[] };
      stack.length = d + 1;
    }
  }
  return top;
}

/** The editor's way of holding the rule: the tree hands back each accepted edit. */
function Editable({ start, onRule, preview: p }: { start: RuleNode; onRule?: (r: Group) => void; preview?: TemplatePreview }) {
  const [rule, setRule] = React.useState<RuleNode>(start);
  return (
    <RuleTree
      rule={rule}
      marks={marksFor(rule, p)}
      onEdit={(r) => {
        setRule(r);
        onRule?.(r);
      }}
    />
  );
}

const node = (c: Element, path: string) => c.querySelector(`[data-signin-node][data-path="${path}"]`) as HTMLElement;
/** A group's own control (not one of a nested group's). */
const own = (g: HTMLElement, sel: string) =>
  [...g.querySelectorAll<HTMLElement>(sel)].find((el) => el.closest('[data-signin-node]') === g) ?? null;

describe('<RuleTree>', () => {
  it('greyed-out parts carry their reason; parts inside go with them; every group shows its score', async () => {
    const p = preview({
      score: { tenths: 44, reason: 'its strongest part' },
      unusable: [[0, 0]],
      groups: [
        { path: [], tenths: 44 },
        { path: [0], tenths: 39 },
        { path: [0, 0], tenths: 0 },
        { path: [0, 1], tenths: 39 },
      ],
    });
    const { container } = render(<RuleTree rule={NESTED} marks={marksFor(NESTED, p)} onEdit={() => {}} />);

    // The password group: greyed out, its reason in words, its score, the line under it.
    const g = node(container, '0.0');
    expect(g.getAttribute('role')).toBe('group');
    expect(g.dataset.depth).toBe('3');
    expect(g.dataset.op).toBe('all');
    expect(g.hasAttribute('data-greyed')).toBe(true);
    expect(g.className).toContain('border-dashed');
    expect(own(g, '[data-signin-why]')!.textContent).toBe("· a part of it can't be met");
    expect(own(g, '[data-signin-gscore]')!.textContent).toBe('0.0');
    expect(own(g, '[data-signin-gline]')!.textContent).toBe("Greyed out: this group can't be met and doesn't count.");

    // Its parts go with it, without a reason of their own.
    for (const k of ['0.0.0', '0.0.1']) {
      const chip = node(container, k);
      expect(chip.dataset.depth).toBe('4');
      expect(chip.hasAttribute('data-greyed')).toBe(true);
      expect(chip.className).toContain('border-dashed');
      expect(chip.querySelector('[data-signin-why]')!.textContent).toBe('');
    }
    expect(node(container, '0.0.0').dataset.leaf).toBe('password');

    // A usable part isn't greyed out.
    for (const k of ['0.1', '0.1.0', '0.1.1', '1', '0', '']) {
      expect(node(container, k).hasAttribute('data-greyed')).toBe(false);
    }
    expect(node(container, '0.1.0').querySelector('[data-signin-why]')!.textContent).toBe('');

    // Every group's score.
    expect(own(node(container, ''), '[data-signin-gscore]')!.textContent).toBe('4.4');
    expect(own(node(container, '0'), '[data-signin-gscore]')!.textContent).toBe('3.9');
    expect(own(node(container, '0.1'), '[data-signin-gscore]')!.textContent).toBe('3.9');
    expect(container.textContent).toContain('Certificate (YubiKey or browser)');
    expect(container.textContent).toContain('Passkey (any kind)');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // A switched-off method says why; the group names it in its line.
    const off: RuleNode = { op: 'any', items: ['family:yubikey', { op: 'all', items: ['password', 'totp'] }] };
    const c2 = render(
      <RuleTree rule={off} marks={marksFor(off, preview({ unusable: [[1], [1, 1]], groups: [{ path: [], tenths: 20 }] }))} onEdit={() => {}} />
    ).container;
    const totp = node(c2, '1.1');
    expect(totp.textContent).toContain('Authenticator app');
    expect(totp.querySelector('[data-signin-why]')!.textContent).toBe('· off on this server');
    expect(own(node(c2, '1'), '[data-signin-gline]')!.textContent).toBe(
      "Greyed out: Authenticator app is off, so this group can't be met and doesn't count."
    );
    expect(own(node(c2, '1'), '[data-signin-gscore]')!.textContent).toBe('—');
    expect(node(c2, '1.0').hasAttribute('data-greyed')).toBe(true);
    cleanup();

    // A family with none of its methods on.
    const fam: RuleNode = { op: 'any', items: ['family:certificate', 'password'] };
    const c3 = render(<RuleTree rule={fam} marks={marksFor(fam, preview({ unusable: [[0]] }))} onEdit={() => {}} />).container;
    expect(node(c3, '0').querySelector('[data-signin-why]')!.textContent).toBe('· none of its methods is on');
    cleanup();

    // A code-only group: an amber frame and the preview's problem, not greyed out.
    const code: RuleNode = { op: 'any', items: ['totp', 'security_key'] };
    const problem = 'An authenticator code can’t be the only way in: put it in an “all of” group with another method.';
    const c4 = render(
      <RuleTree rule={code} marks={marksFor(code, preview({ code_only: [[]], problem }))} onEdit={() => {}} />
    ).container;
    const top = node(c4, '');
    expect(top.hasAttribute('data-code-only')).toBe(true);
    expect(top.hasAttribute('data-greyed')).toBe(false);
    expect(top.className).toContain('border-warn');
    expect(own(top, '[data-signin-gline]')!.textContent).toBe(problem);
    expect((await axe(c4, AXE_RULES)).violations).toEqual([]);
  });

  it('chips, selects and add controls with their hooks', async () => {
    const onRule = vi.fn();
    const { container } = render(<Editable start={NESTED} onRule={onRule} />);
    const tree = container.querySelector('[data-signin-tree]') as HTMLElement;
    expect(tree).toBe(node(container, ''));
    expect(tree.dataset.depth).toBe('1');

    // Each group: "Require", its op select, its score, its reason; below level 1 a remove button.
    const top = node(container, '');
    expect(top.textContent).toContain('Require');
    const op = own(top, '[data-signin-action="op"]') as HTMLSelectElement;
    expect(op.tagName).toBe('SELECT');
    expect(op.value).toBe('all');
    expect([...op.options].map((o) => o.textContent)).toEqual(['all of', 'any of']);
    expect(own(top, '[data-signin-gscore]')).not.toBeNull();
    expect(own(top, '[data-signin-why]')).not.toBeNull();
    expect(own(top, '[data-signin-items]')).not.toBeNull();
    expect(own(top, '[data-signin-gnote]')!.getAttribute('role')).toBe('alert');
    expect(own(top, '[data-signin-action="remove"]')).toBeNull();
    const g0 = node(container, '0');
    expect(own(g0, '[data-signin-action="remove"]')!.getAttribute('aria-label')).toBe('Remove this group');

    // A chip: its label, the leaf and a remove button named after it.
    const cert = node(container, '1');
    expect(cert.dataset.leaf).toBe('family:certificate');
    expect(cert.dataset.depth).toBe('2');
    expect(cert.querySelector('[data-signin-action="remove"]')!.getAttribute('aria-label')).toBe(
      'Remove Certificate (YubiKey or browser)'
    );

    // + method: the Methods and Families option groups.
    const add = own(top, '[data-signin-action="add-method"]') as HTMLSelectElement;
    expect(add.value).toBe('');
    expect(add.options[0]!.textContent).toBe('+ method');
    expect([...add.querySelectorAll('optgroup')].map((g) => g.label)).toEqual(['Methods', 'Families']);
    expect(add.querySelectorAll('optgroup')[0]!.querySelectorAll('option')).toHaveLength(7);
    expect(add.querySelectorAll('optgroup')[1]!.querySelectorAll('option')).toHaveLength(3);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // TestSignInEditorDepthLimit: "+ group" at levels 1 and 2, never on a level-3 group.
    const groups = [...container.querySelectorAll<HTMLElement>('[data-signin-node][data-op]')];
    expect(groups.map((g) => g.dataset.depth)).toEqual(['1', '2', '3', '3']);
    for (const g of groups) {
      expect(!!own(g, '[data-signin-action="add-group"]')).toBe(g.dataset.depth !== '3');
      expect(own(g, '[data-signin-action="add-method"]')).not.toBeNull();
    }
    expect(container.querySelectorAll('[data-signin-action="add-group"]')).toHaveLength(2);

    // op: the group's all / any, the focus stays on its select.
    fireEvent.change(own(g0, '[data-signin-action="op"]')!, { target: { value: 'all' } });
    expect(onRule).toHaveBeenLastCalledWith(
      expect.objectContaining({ items: [expect.objectContaining({ op: 'all' }), 'family:certificate'] })
    );
    expect(node(container, '0').dataset.op).toBe('all');
    expect(document.activeElement).toBe(own(node(container, '0'), '[data-signin-action="op"]'));

    // add-method: into the group, the focus back on its + method.
    fireEvent.change(own(node(container, ''), '[data-signin-action="add-method"]')!, { target: { value: 'password' } });
    expect(node(container, '2').dataset.leaf).toBe('password');
    const topAdd = own(node(container, ''), '[data-signin-action="add-method"]') as HTMLSelectElement;
    expect(topAdd.value).toBe('');
    expect(document.activeElement).toBe(topAdd);

    // A leaf already in the group: refused next to its add controls, nothing changes.
    const calls = onRule.mock.calls.length;
    fireEvent.change(topAdd, { target: { value: 'password' } });
    expect(onRule.mock.calls.length).toBe(calls);
    expect(own(node(container, ''), '[data-signin-gnote]')!.textContent).toBe('Password is already in this group.');

    // add-group: an empty "all of" group, the focus on its + method; the note is gone.
    fireEvent.click(own(node(container, ''), '[data-signin-action="add-group"]')!);
    const fresh = node(container, '3');
    expect(fresh.dataset.op).toBe('all');
    expect(fresh.dataset.depth).toBe('2');
    expect(document.activeElement).toBe(own(fresh, '[data-signin-action="add-method"]'));
    expect(own(node(container, ''), '[data-signin-gnote]')!.textContent).toBe('');

    // remove a chip: the focus on its group's + method.
    fireEvent.click(node(container, '2').querySelector('[data-signin-action="remove"]')!);
    expect(node(container, '2').dataset.op).toBe('all');
    expect(document.activeElement).toBe(own(node(container, ''), '[data-signin-action="add-method"]'));

    // remove a group.
    fireEvent.click(own(node(container, '2'), '[data-signin-action="remove"]')!);
    expect(node(container, '2')).toBeNull();
    expect(JSON.stringify(ruleFromTree(container))).toBe(
      JSON.stringify({ ...(NESTED as Group), items: [{ ...((NESTED as Group).items[0] as Group), op: 'all' }, 'family:certificate'] })
    );

    // TestSignInEditorItemLimit: a full group shows the note and no add controls.
    cleanup();
    const c2 = render(<Editable start={EIGHT} />).container;
    const full = node(c2, '');
    expect(own(full, '[data-signin-full]')!.textContent).toBe('8 items: the most a group holds');
    expect(own(full, '[data-signin-action="add-method"]')).toBeNull();
    expect(own(full, '[data-signin-action="add-group"]')).toBeNull();
    expect(c2.querySelectorAll('[data-signin-full]')).toHaveLength(1);
    // Only the nested group's "+ method" and "+ group".
    expect(c2.querySelectorAll('[data-signin-action="add-method"]')).toHaveLength(1);
    expect(c2.querySelectorAll('[data-signin-action="add-group"]')).toHaveLength(1);
    expect((await axe(c2, AXE_RULES)).violations).toEqual([]);
  });

  it('round trip of every built-in shape and the nested example through the rendered tree', () => {
    for (const r of SHAPES) {
      const want = JSON.stringify(r);
      const onRule = vi.fn();
      const { container } = render(<Editable start={r} onRule={onRule} />);
      // The rendered tree is the rule.
      expect(JSON.stringify(ruleFromTree(container))).toBe(want);

      // No-op edits through the UI: the top group's op there and back, a
      // method added and removed again.
      const top = node(container, '');
      const was = (r as Group).op;
      fireEvent.change(own(top, '[data-signin-action="op"]')!, { target: { value: was === 'all' ? 'any' : 'all' } });
      fireEvent.change(own(node(container, ''), '[data-signin-action="op"]')!, { target: { value: was } });
      const n = (r as Group).items.length;
      const leaf = (r as Group).items.includes('browser_cert') ? 'password' : 'browser_cert';
      fireEvent.change(own(node(container, ''), '[data-signin-action="add-method"]')!, { target: { value: leaf } });
      fireEvent.click(node(container, String(n)).querySelector('[data-signin-action="remove"]')!);

      expect(onRule).toHaveBeenCalledTimes(4);
      expect(JSON.stringify(onRule.mock.lastCall![0])).toBe(want);
      expect(JSON.stringify(ruleFromTree(container))).toBe(want);
      cleanup();
    }
  });
});
