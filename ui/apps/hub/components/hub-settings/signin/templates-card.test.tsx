/**
 * Plan 7a Task 4: the Templates card (the old templatesHtml): the table
 * with its badges, the problem in amber, the in-use lock with its reason
 * on the page under the switch (the template half of TestSignInSwitchWhy:
 * no title, no "why?"), Edit… / New template…, the switch applying at
 * once, the default pick asking the Hub first, and Adding a stronger
 * method applying at once.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { SignInChange, SignInView } from '@portcullis/api';
import { TemplatesCard } from './templates-card';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { PASSWORD_IMPACT, SIGNIN_TEMPLATES, mockupView } from '../../../test/fixtures/signin';
import { countsInvalidated, mountCard, refusal, seedCounts, signinWrites } from '../../../test/signin-cards';
import { json } from '../../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const row = (id: string) => document.querySelector(`[data-signin-template-row="${id}"]`) as HTMLElement;
const sw = (id: string) => row(id).querySelector('[role="switch"]') as HTMLElement;
const edit = (id: string) => document.querySelector(`[data-signin-action="edit"][data-id="${id}"]`) as HTMLElement;
const pick = () => document.querySelector('[data-signin-action="default"]') as HTMLSelectElement;
const changed = (view: SignInView): SignInChange => ({ view, restarts: [], warnings: [] });
const withTemplate = (id: string, over: Partial<SignInView['templates'][number]>, rest: Partial<SignInView> = {}) =>
  mockupView({ templates: SIGNIN_TEMPLATES.map((t) => (t.id === id ? { ...t, ...over } : t)), ...rest });

const PASSKEY_WHY = "Can't be disabled: used by Nextcloud · Family, Immich. Pick another template there first.";

describe('<TemplatesCard>', () => {
  it('rows, badges, in-use lock and edit', async () => {
    stubWide(true);
    const onEdit = vi.fn();
    const onNew = vi.fn();
    const certsOff = withTemplate('certs', { enabled: false });
    const { container, calls, client } = mountCard(
      (v) => <TemplatesCard view={v} onEdit={onEdit} onNew={onNew} />,
      [mockupView()],
      {
        'PUT /api/signin/templates/certs/enabled': () => json(changed(certsOff)),
      }
    );
    const card = await screen.findByRole('region', { name: /Templates/ });
    expect(card.id).toBe('templates');
    expect(card.textContent).toContain(
      'Named rules over the methods, each with a score out of 5. Only enabled ones appear in the drop-downs; one in use can’t be disabled. Each app picks one in its Settings tab.'
    );
    expect([...card.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual([
      'Template',
      'Rule',
      'Score',
      'Used by',
      'On',
      'Actions',
    ]);
    expect([...card.querySelectorAll('[data-signin-template-row]')].map((r) => r.getAttribute('data-signin-template-row'))).toEqual(
      SIGNIN_TEMPLATES.map((t) => t.id)
    );

    // Badges: built-in, default.
    expect(within(row('strong')).getByText('built-in')).toBeTruthy();
    expect(within(row('strong')).getByText('default')).toBeTruthy();
    expect(within(row('passkey')).getByText('built-in')).toBeTruthy();
    expect(within(row('passkey')).queryByText('default')).toBeNull();
    expect(within(row('family')).queryByText('built-in')).toBeNull();

    // Rule, problem in amber, score, used by.
    expect(row('pw-code').textContent).toContain('A password, then an authenticator code.');
    const problem = within(row('pw-code')).getByText('Can’t be met: Authenticator app is off.');
    expect(problem.closest('[data-signin-problem]')!.className).toContain('text-warn-text');
    expect(within(row('strong')).getByText('4.0 / 5')).toBeTruthy();
    expect(row('passkey').textContent).toContain('Nextcloud · Family, Immich');
    expect(row('certs').textContent).toContain('—');

    // In use and enabled: locked, its reason under the switch, no title, no "why?".
    const s = sw('passkey');
    expect(s).toBeDisabled();
    expect(s.getAttribute('aria-checked')).toBe('true');
    expect(s.getAttribute('aria-label')).toBe('Passkey');
    const described = s.getAttribute('aria-describedby')!.split(' ').map((id) => document.getElementById(id)!.textContent);
    expect(described).toEqual([PASSKEY_WHY, "In use: can't be disabled."]);
    expect(row('passkey').querySelector('[data-locked="in_use"]')!.textContent).toBe("In use: can't be disabled.");
    expect(row('passkey').textContent).toContain(PASSKEY_WHY);
    expect(card.querySelector('[title]')).toBeNull();
    expect(card.textContent).not.toContain('why?');
    expect(sw('strong')).toBeDisabled();
    // Not in use, or disabled: a plain switch.
    for (const id of ['certs', 'pw-code', 'code-only']) {
      expect(sw(id)).not.toBeDisabled();
      expect(row(id).querySelector('[data-locked]')).toBeNull();
      expect(sw(id).hasAttribute('aria-describedby')).toBe(false);
    }
    expect(sw('pw-code').getAttribute('aria-checked')).toBe('false');

    // Edit… and New template….
    expect(edit('passkey').textContent).toBe('Edit… Passkey');
    expect(row('passkey').contains(edit('passkey'))).toBe(true);
    fireEvent.click(edit('passkey'));
    expect(onEdit).toHaveBeenCalledWith('passkey');
    const nw = card.querySelector('[data-signin-action="new"]') as HTMLElement;
    expect(nw.textContent).toBe('New template…');
    fireEvent.click(nw);
    expect(onNew).toHaveBeenCalledTimes(1);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // The switch applies at once (no impact asked), with a toast.
    seedCounts(client);
    fireEvent.click(sw('certs'));
    await screen.findByText('Certificate is disabled.');
    expect(signinWrites(calls)).toEqual(['PUT /api/signin/templates/certs/enabled']);
    expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ on: false });
    await waitFor(() => expect(sw('certs').getAttribute('aria-checked')).toBe('false'));
    expect(countsInvalidated(client)).toBe(true);

    // A stale view (Family easy looked unused): the Hub refuses, under the
    // switch, with what uses it; the view is read again and the lock is back.
    cleanup();
    const FAMILY_WHY = '"Family easy" is in use by Jellyfin, Mealie, Metrics: pick another template there first';
    const second = mountCard(
      (v) => <TemplatesCard view={v} onEdit={onEdit} onNew={onNew} />,
      [withTemplate('family', { used_by: [] }), mockupView()],
      {
        'PUT /api/signin/templates/family/enabled': () =>
          refusal(409, FAMILY_WHY, 'in_use', 'instance:jellyfin,instance:mealie,core_page:metrics'),
      }
    );
    await screen.findByRole('region', { name: /Templates/ });
    expect(sw('family')).not.toBeDisabled();
    const before = second.reads();
    fireEvent.click(sw('family'));
    const err = await waitFor(() => {
      const e = row('family').querySelector('[data-signin-err="template:family"]');
      expect(e).not.toBeNull();
      return e as HTMLElement;
    });
    expect(err.querySelector('[data-in-use]')).not.toBeNull();
    expect(err.textContent).toContain(FAMILY_WHY);
    expect(err.textContent).toContain('App jellyfin');
    await waitFor(() => expect(second.reads()).toBeGreaterThan(before));
    await waitFor(() => expect(sw('family')).toBeDisabled());
    expect(sw('family').getAttribute('aria-checked')).toBe('true');
    expect(screen.queryByText('Family easy is disabled.')).toBeNull();
  });

  it('below md: cards, the first 4, then Show 2 more templates', async () => {
    stubWide(false);
    const onEdit = vi.fn();
    const { container } = mountCard((v) => <TemplatesCard view={v} onEdit={onEdit} onNew={() => {}} />, [mockupView()]);
    const card = await screen.findByRole('region', { name: /Templates/ });
    expect(card.querySelector('table')).toBeNull();
    expect([...card.querySelectorAll('[data-signin-template-row]')].map((r) => r.getAttribute('data-signin-template-row'))).toEqual([
      'strong',
      'passkey',
      'pw-code',
      'family',
    ]);
    expect(row('passkey').textContent).toContain('2.0 / 5 · used by Nextcloud · Family, Immich');
    expect(row('passkey').textContent).toContain("In use: can't be disabled.");
    expect(row('pw-code').textContent).toContain('Can’t be met: Authenticator app is off.');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    fireEvent.click(within(card).getByRole('button', { name: 'Show 2 more templates' }));
    expect(card.querySelectorAll('[data-signin-template-row]')).toHaveLength(6);
    expect(within(card).queryByRole('button', { name: /Show .* more/ })).toBeNull();
    fireEvent.click(edit('code-only'));
    expect(onEdit).toHaveBeenCalledWith('code-only');
  });

  it('default pick asks the Hub first', async () => {
    stubWide(true);
    let impact = PASSWORD_IMPACT;
    const passkeyDefault = mockupView({ default: 'passkey' });
    const { container, calls, client } = mountCard(
      (v) => <TemplatesCard view={v} onEdit={() => {}} onNew={() => {}} />,
      [mockupView()],
      {
        'POST /api/signin/impact': () => json(impact),
        'PUT /api/signin/default': () => json(changed(passkeyDefault)),
      }
    );
    await screen.findByRole('region', { name: /Templates/ });
    const sel = await waitFor(() => {
      expect(pick()).not.toBeDisabled();
      return pick();
    });
    expect(screen.getByRole('combobox', { name: 'Default for everything' })).toBe(sel);
    expect(document.getElementById(sel.getAttribute('aria-describedby')!)!.textContent).toBe(
      'Apps and pages that don’t pick one.'
    );
    // The usable templates (and the default), each "<name> · <score>".
    expect([...sel.options].map((o) => [o.value, o.textContent])).toEqual([
      ['strong', 'Strong · 4.0 / 5'],
      ['passkey', 'Passkey · 2.0 / 5'],
      ['family', 'Family easy · 1.0 / 5'],
      ['certs', 'Certificate · 2.5 / 5'],
    ]);
    expect(sel.value).toBe('strong');

    // Someone blocked: the dialog; Cancel changes nothing.
    fireEvent.change(sel, { target: { value: 'passkey' } });
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByRole('heading', { name: 'Make Passkey the default?' })).toBeTruthy();
    expect(dlg.querySelector('[data-signin-confirm="default"]')).not.toBeNull();
    expect(signinWrites(calls)).toEqual(['POST /api/signin/impact']);
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ default: 'passkey' });
    fireEvent.click(document.querySelector('[data-signin-action="impact-cancel"]')!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(pick().value).toBe('strong'));
    expect(signinWrites(calls)).toEqual(['POST /api/signin/impact']);

    // Approved: the PUT, and the new default.
    calls.length = 0;
    seedCounts(client);
    fireEvent.change(pick(), { target: { value: 'passkey' } });
    await screen.findByRole('dialog');
    fireEvent.click(document.querySelector('[data-signin-action="impact-apply"]')!);
    await waitFor(() => expect(pick().value).toBe('passkey'));
    expect(signinWrites(calls)).toEqual(['POST /api/signin/impact', 'PUT /api/signin/default']);
    expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ template: 'passkey' });
    await waitFor(() => expect(within(row('passkey')).getByText('default')).toBeTruthy());
    expect(within(row('strong')).queryByText('default')).toBeNull();
    expect(pick().hasAttribute('aria-busy')).toBe(false);
    expect(countsInvalidated(client)).toBe(true);

    // Nobody blocked: applied at once, no dialog.
    impact = { affected: [], unknown: '' };
    calls.length = 0;
    fireEvent.change(pick(), { target: { value: 'strong' } });
    await waitFor(() => expect(signinWrites(calls)).toEqual(['POST /api/signin/impact', 'PUT /api/signin/default']));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('a refused default pick shows under it; Adding a stronger method applies at once', async () => {
    stubWide(true);
    let stronger = false;
    const { calls, client } = mountCard(
      (v) => <TemplatesCard view={v} onEdit={() => {}} onNew={() => {}} />,
      [mockupView()],
      {
        'POST /api/signin/impact': () => refusal(404, 'no sign-in template certs'),
        'PUT /api/signin/add-stronger': () => {
          stronger = true;
          return new Response(null, { status: 204 });
        },
        'GET /api/signin': () => json(mockupView({ add_stronger: stronger })),
      }
    );
    await screen.findByRole('region', { name: /Templates/ });
    await waitFor(() => expect(pick()).not.toBeDisabled());
    const reads = () => calls.filter((c) => c.method === 'GET' && c.path === '/api/signin').length;
    const before = reads();
    fireEvent.change(pick(), { target: { value: 'certs' } });
    const err = await waitFor(() => {
      const e = document.querySelector('[data-signin-err="default"]');
      expect(e?.textContent).toBe('no sign-in template certs');
      return e as HTMLElement;
    });
    expect(err.getAttribute('role')).toBe('alert');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
    expect(pick().value).toBe('strong');

    // Adding a stronger method: its hint, at once, a 204 → the view read again.
    const add = screen.getByRole('switch', { name: 'Let people add a stronger method than the one they signed in with' });
    expect(add.getAttribute('data-signin-action')).toBe('add-stronger');
    expect(add.getAttribute('aria-checked')).toBe('false');
    expect(document.getElementById(add.getAttribute('aria-describedby')!)!.textContent).toBe(
      'Off: someone signed in with a password can only add methods as strong as that; anything stronger needs an administrator’s setup link.'
    );
    // The visible words are its <label>: clicking them switches it.
    const label = screen.getByText('Let people add a stronger method than the one they signed in with');
    expect(label.tagName).toBe('LABEL');
    expect(label.getAttribute('for')).toBe(add.id);
    expect(label.getAttribute('aria-hidden')).toBeNull();
    calls.length = 0;
    seedCounts(client);
    fireEvent.click(label);
    await screen.findByText('Adding a stronger method is switched on.');
    await waitFor(() => expect(add.getAttribute('aria-checked')).toBe('true'));
    expect(signinWrites(calls)).toEqual(['PUT /api/signin/add-stronger']);
    expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ on: true });
    expect(countsInvalidated(client)).toBe(true);
  });
});
