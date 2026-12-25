/**
 * Plan 7a Task 5: the template editor sheet (the old editorHtml /
 * saveEditor / deleteTemplate / runPreview, web/signin.js; the mockup's
 * "New template" and "Edit template: Passkey" sheets).
 *
 * Review Focus 1: the preview answers only for the draft it is for: a
 * slower answer for an older draft is dropped (score, reason, sentence,
 * problem, the tree's marks and "Who it affects"), Save follows the latest
 * answer, and a failed preview says why in data-signin-problem with Save
 * off. Review Focus 6 (ruling R13): while impersonating the editor opens
 * but asks for no preview (the Hub refuses that POST too): the template's
 * saved score, reason, sentence and problem show, "Who it affects" says
 * it's read-only, and Save and Delete are off with "Read-only while
 * impersonating".
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { RuleNode, SignInChange, SignInView, TemplatePreview } from '@portcullis/api';
import { TemplateEditorSheet } from './template-editor-sheet';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { SIGNIN_TEMPLATES, mockupView } from '../../../test/fixtures/signin';
import { countsInvalidated, mountCard, refusal, seedCounts, signinWrites, type Call } from '../../../test/signin-cards';
import { templateById } from '../../../lib/hub-settings/signin/model';
import { IMPERSONATING, json, makeSession } from '../../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Tpl = SignInView['templates'][number];
const withTemplate = (id: string, over: Partial<Tpl>) =>
  mockupView({ templates: SIGNIN_TEMPLATES.map((t) => (t.id === id ? { ...t, ...over } : t)) });
const changed = (view: SignInView): SignInChange => ({ view, restarts: [], warnings: [] });

const preview = (over: Partial<TemplatePreview> = {}): TemplatePreview => ({
  sentence: 'Any passkey.',
  score: { tenths: 20, reason: 'any of = the weakest way in: Passkey (any kind), 2.0.' },
  affected: [],
  unusable: [],
  groups: [{ path: [], tenths: 20 }],
  code_only: [],
  ...over,
});

const ed = () => document.querySelector('[data-signin-ed]') as HTMLElement;
const field = (k: string) => document.querySelector(`[data-signin-field="${k}"]`) as HTMLInputElement;
const action = (a: string) => document.querySelector(`[data-signin-action="${a}"]`) as HTMLButtonElement;
const hook = (h: string) => document.querySelector(`[data-${h}]`) as HTMLElement;
const nodeAt = (k: string) => document.querySelector(`[data-signin-node][data-path="${k}"]`) as HTMLElement;
const topAdd = () =>
  [...document.querySelectorAll<HTMLSelectElement>('[data-signin-action="add-method"]')].find(
    (el) => el.closest('[data-signin-node][data-op]') === nodeAt('')
  )!;
const previews = (calls: Call[]) =>
  calls.filter((c) => c.path === '/api/signin/templates/preview').map((c) => c.body as { id?: string; name?: string; rule: RuleNode });
const ruleKey = (r: RuleNode) => JSON.stringify(r);

/** A preview route answering by the draft's rule; a rule without an answer waits until let go. */
function previewRoute(answers: Record<string, () => Response | Promise<Response>>) {
  return async (req: Request) => {
    const body = (await req.clone().json()) as { rule: RuleNode };
    const a = answers[ruleKey(body.rule)];
    if (!a) throw new Error('no preview answer for ' + ruleKey(body.rule));
    return a();
  };
}

describe('<TemplateEditorSheet>', () => {
  it('new: the id follows the name until typed; save posts id, name and rule', async () => {
    stubWide(true);
    const onClose = vi.fn();
    const start: RuleNode = { op: 'any', items: ['family:passkey'] };
    const done = mockupView();
    const { client, calls } = mountCard(() => <TemplateEditorSheet onClose={onClose} />, [mockupView()], {
      'POST /api/signin/templates/preview': () => json(preview()),
      'POST /api/signin/templates': () => json(changed(done)),
    });
    await waitFor(() => expect(ed()).not.toBeNull());
    seedCounts(client);
    const sheet = hook('signin-editor');
    expect(sheet.getAttribute('role')).toBe('dialog');
    expect(screen.getByRole('heading', { name: 'New template' })).toBeTruthy();
    expect(sheet.textContent).toContain('Settings → Sign-in → Templates');
    expect(ed().dataset.new).toBe('1');
    expect(ed().dataset.unused).toBe('1');
    expect(ed().dataset.id).toBe('');

    // Name and Id, the id's hint; the rule and its note.
    expect(field('name').maxLength).toBe(48);
    expect(field('id').maxLength).toBe(32);
    expect(field('id').placeholder).toBe('from the name');
    expect(sheet.textContent).toContain('It never changes.');
    expect(hook('signin-tree')).toBe(nodeAt(''));
    expect(nodeAt('0').dataset.leaf).toBe('family:passkey');
    expect(sheet.textContent).toContain(
      "Groups nest up to 3 levels, at most 8 items each. Greyed-out parts can't be met with the methods that are on: they don't count."
    );
    expect(sheet.textContent).toContain(
      'all of = the strongest part + 0.4 per extra part · any of = the weakest part · at most 5'
    );
    expect(action('delete')).toBeNull();

    // The id follows the name...
    fireEvent.change(field('name'), { target: { value: 'Família Plus' } });
    expect(field('id').value).toBe('familia-plus');
    // ...until the admin types in it.
    fireEvent.change(field('id'), { target: { value: 'fam' } });
    fireEvent.change(field('name'), { target: { value: 'Family plus' } });
    expect(field('id').value).toBe('fam');

    // The preview: for the draft (no id for a new one), the name trimmed.
    await waitFor(() => expect(hook('signin-score').textContent).toBe('2.0 / 5'));
    expect(previews(calls).at(-1)).toEqual({ name: 'Family plus', rule: start });
    expect(hook('signin-affects').textContent).toBe('Nobody yet: no app or page uses it.');
    expect(action('save').textContent).toBe('Save template');
    await waitFor(() => expect(action('save').disabled).toBe(false));
    expect((await axe(document.body, AXE_RULES)).violations).toEqual([]);

    fireEvent.click(action('save'));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    const post = calls.find((c) => c.method === 'POST' && c.path === '/api/signin/templates')!;
    expect(post.body).toEqual({ id: 'fam', name: 'Family plus', rule: start });
    expect(await screen.findByText('Template saved.')).toBeTruthy();
    expect(countsInvalidated(client)).toBe(true);
  });

  it('a new one without a typed id saves the id from the name; a refusal keeps the draft', async () => {
    stubWide(false);
    const onClose = vi.fn();
    const { calls } = mountCard(() => <TemplateEditorSheet onClose={onClose} />, [mockupView()], {
      'POST /api/signin/templates/preview': () => json(preview()),
      'POST /api/signin/templates': () => refusal(409, 'a template with id family-plus already exists'),
    });
    await waitFor(() => expect(ed()).not.toBeNull());
    // Below md: full screen.
    expect(hook('signin-editor').className).toContain('h-dvh');
    expect(hook('signin-editor').textContent).toContain('Settings → Sign-in → Templates');
    fireEvent.change(field('name'), { target: { value: 'Family plus' } });
    await waitFor(() => expect(action('save').disabled).toBe(false));
    fireEvent.click(action('save'));
    const err = await waitFor(() => {
      const e = document.querySelector('[data-signin-err="save"]');
      expect(e).not.toBeNull();
      return e as HTMLElement;
    });
    expect(err.textContent).toBe('a template with id family-plus already exists');
    expect(err.getAttribute('role')).toBe('alert');
    expect(calls.find((c) => c.method === 'POST' && c.path === '/api/signin/templates')!.body).toMatchObject({
      id: 'family-plus',
      name: 'Family plus',
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(field('name').value).toBe('Family plus');
  });

  it('score, reason, sentence, problem and who it affects from the latest preview', async () => {
    stubWide(true);
    const onClose = vi.fn();
    const R0: RuleNode = { op: 'any', items: ['password', 'passkey_synced'] };
    const R1: RuleNode = { op: 'any', items: ['password'] };
    const R2: RuleNode = { op: 'any', items: ['password', 'security_key'] };
    const R3: RuleNode = { op: 'any', items: ['password', 'yubikey_cert'] };
    const R4: RuleNode = { op: 'any', items: ['password', 'yubikey_cert', 'passkey_device'] };
    let letGo: (() => void) | undefined;
    const view = withTemplate('family', { rule: R0 });
    const { calls, client } = mountCard(
      (v) => <TemplateEditorSheet template={templateById(v, 'family')} onClose={onClose} />,
      [view],
      {
        'POST /api/signin/templates/preview': previewRoute({
          [ruleKey(R0)]: () =>
            json(preview({ sentence: 'A password or a synced passkey.', score: { tenths: 10, reason: 'R0 reason' }, groups: [{ path: [], tenths: 10 }] })),
          // The older draft's answer: slow, without a problem.
          [ruleKey(R1)]: () =>
            new Promise<Response>((res) => {
              letGo = () =>
                res(
                  json(
                    preview({
                      sentence: 'STALE sentence',
                      score: { tenths: 40, reason: 'STALE reason' },
                      groups: [{ path: [], tenths: 40 }],
                    })
                  )
                );
            }),
          [ruleKey(R2)]: () =>
            json(
              preview({
                sentence: 'A password or a YubiKey touch.',
                score: { tenths: 25, reason: 'R2 reason' },
                problem: 'R2 problem',
                unusable: [[1]],
                groups: [{ path: [], tenths: 25 }],
                affected: [
                  {
                    kind: 'instance',
                    instance: 'jellyfin',
                    name: 'Jellyfin',
                    blocked: [{ user: 'bob', why: 'password only' }],
                  },
                ],
              })
            ),
          [ruleKey(R3)]: () =>
            json(preview({ sentence: 'A password or a YubiKey certificate.', score: { tenths: 30, reason: 'R3 reason' }, groups: [{ path: [], tenths: 30 }] })),
          [ruleKey(R4)]: () => refusal(400, "the rule can't be read"),
        }),
        'PUT /api/signin/templates/family': () => json(changed(view)),
      }
    );
    await waitFor(() => expect(ed()).not.toBeNull());
    seedCounts(client);
    expect(screen.getByRole('heading', { name: 'Edit template: Family easy' })).toBeTruthy();
    expect(hook('signin-editor').textContent).toContain('used by Jellyfin, Mealie, Metrics');
    expect(ed().dataset.id).toBe('family');
    expect(ed().hasAttribute('data-new')).toBe(false);
    expect(ed().hasAttribute('data-unused')).toBe(false);
    expect(field('id')).toBeNull();
    expect(field('name').value).toBe('Family easy');

    // Pending first: no score yet, Save off.
    expect(hook('signin-score').textContent).toBe('…');
    expect(action('save').disabled).toBe(true);
    await waitFor(() => expect(hook('signin-score').textContent).toBe('1.0 / 5'));
    expect(hook('signin-reason').textContent).toBe('R0 reason');
    expect(hook('signin-sentence').textContent).toBe('A password or a synced passkey.');
    expect(hook('signin-problem').textContent).toBe('');
    expect(hook('signin-problem').getAttribute('role')).toBe('status');
    expect(hook('signin-affects').textContent).toBe('Everyone who uses it can meet it.');
    expect(previews(calls)).toEqual([{ id: 'family', name: 'Family easy', rule: R0 }]);
    await waitFor(() => expect(action('save').disabled).toBe(false));

    // Remove a chip; its preview goes out and hangs.
    fireEvent.click(nodeAt('1').querySelector('[data-signin-action="remove"]')!);
    await waitFor(() => expect(previews(calls).map((b) => b.rule)).toEqual([R0, R1]));
    expect(action('save').disabled).toBe(true);
    // Add another: its preview answers first; then the older one lands.
    fireEvent.change(topAdd(), { target: { value: 'security_key' } });
    await waitFor(() => expect(hook('signin-score').textContent).toBe('2.5 / 5'));
    letGo!();
    await new Promise((r) => setTimeout(r, 50));
    // Only the latest draft's answer shows: score, reason, sentence, problem, marks, who it affects.
    expect(hook('signin-score').textContent).toBe('2.5 / 5');
    expect(hook('signin-reason').textContent).toBe('R2 reason');
    expect(hook('signin-sentence').textContent).toBe('A password or a YubiKey touch.');
    expect(hook('signin-problem').textContent).toBe('R2 problem');
    expect(nodeAt('1').querySelector('[data-signin-why]')!.textContent).toBe('· off on this server');
    expect(hook('signin-affects').textContent).toContain("1 person can't sign in to Jellyfin with it");
    expect(hook('signin-affects').textContent).toContain('bob (password only)');
    // The latest answer has a problem: Save stays off (the dropped one had none).
    expect(action('save').disabled).toBe(true);
    expect((await axe(document.body, AXE_RULES)).violations).toEqual([]);

    // Remove and add within 300 ms: one preview, for the final draft only.
    fireEvent.click(nodeAt('1').querySelector('[data-signin-action="remove"]')!);
    fireEvent.change(topAdd(), { target: { value: 'yubikey_cert' } });
    await waitFor(() => expect(hook('signin-score').textContent).toBe('3.0 / 5'));
    expect(previews(calls).map((b) => b.rule)).toEqual([R0, R1, R2, R3]);
    expect(hook('signin-problem').textContent).toBe('');
    expect(nodeAt('1').querySelector('[data-signin-why]')!.textContent).toBe('');
    await waitFor(() => expect(action('save').disabled).toBe(false));

    // A failed preview: its text in the problem, the score "—", Save off.
    fireEvent.change(topAdd(), { target: { value: 'passkey_device' } });
    await waitFor(() => expect(hook('signin-problem').textContent).toBe("the rule can't be read"));
    expect(hook('signin-score').textContent).toBe('—');
    expect(hook('signin-sentence').textContent).toBe('');
    expect(action('save').disabled).toBe(true);

    // Back to a rule that previews: Save follows that answer and PUTs {name, rule}.
    fireEvent.click(nodeAt('2').querySelector('[data-signin-action="remove"]')!);
    fireEvent.change(field('name'), { target: { value: 'Family plus ' } });
    await waitFor(() => expect(action('save').disabled).toBe(false));
    expect(hook('signin-score').textContent).toBe('3.0 / 5');
    fireEvent.click(action('save'));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ name: 'Family plus', rule: R3 });
    expect(countsInvalidated(client)).toBe(true);
  });

  it('cancel closes; delete asks with Cancel focused', async () => {
    stubWide(true);
    const onClose = vi.fn();
    const after = mockupView({ templates: SIGNIN_TEMPLATES.filter((t) => t.id !== 'family') });
    let deletes = 0;
    // As the section does: the template as last seen once a re-read drops it.
    const seen = templateById(withTemplate('family', { used_by: [] }), 'family');
    const { calls, client } = mountCard(
      (v) => <TemplateEditorSheet template={templateById(v, 'family') ?? seen} onClose={onClose} />,
      [withTemplate('family', { used_by: [] }), after],
      {
        'POST /api/signin/templates/preview': () => json(preview()),
        'DELETE /api/signin/templates/family': () =>
          deletes++ === 0
            ? refusal(409, '"Family easy" is in use by Jellyfin: pick another template there first', 'in_use', 'instance:jellyfin')
            : new Response(null, { status: 204 }),
      }
    );
    await waitFor(() => expect(ed()).not.toBeNull());
    seedCounts(client);
    expect(ed().dataset.unused).toBe('1');

    // Cancel and Esc close it.
    fireEvent.click(action('cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.activeElement || document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);

    // Delete… asks first, Cancel focused; Cancel sends nothing.
    const del = action('delete');
    expect(del.textContent).toBe('Delete…');
    expect(del.className).toContain('text-danger');
    fireEvent.click(del);
    expect(await screen.findByRole('heading', { name: 'Delete the template Family easy?' })).toBeTruthy();
    expect(screen.getByText("This can't be undone. No app or page uses it.")).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Cancel'));
    const approve = screen.getByRole('button', { name: 'Delete' });
    expect(approve.className).toContain('bg-danger');
    fireEvent.click(document.activeElement as HTMLElement);
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Delete the template Family easy?' })).toBeNull());
    expect(signinWrites(calls).filter((w) => w.startsWith('DELETE'))).toEqual([]);

    // A refusal (in use) shows under the footer with what uses it; the sheet stays.
    fireEvent.click(action('delete'));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    const err = await waitFor(() => {
      const e = document.querySelector('[data-signin-err="save"]');
      expect(e).not.toBeNull();
      return e as HTMLElement;
    });
    expect(err.textContent).toContain('is in use by Jellyfin');
    expect(err.textContent).toContain('Used by:');
    expect(onClose).toHaveBeenCalledTimes(2);

    // Approved: DELETE, the view and the counts read again, the sheet closes.
    fireEvent.click(action('delete'));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(3));
    expect(signinWrites(calls).filter((w) => w.startsWith('DELETE'))).toEqual([
      'DELETE /api/signin/templates/family',
      'DELETE /api/signin/templates/family',
    ]);
    expect(countsInvalidated(client)).toBe(true);
    expect(await screen.findByText('Template deleted.')).toBeTruthy();
  });

  it('opens on the Name field; Cancel, Esc and outside clicks wait while a save is in flight', async () => {
    stubWide(true);
    const onClose = vi.fn();
    let letGo: () => void = () => {};
    const held = new Promise<void>((r) => (letGo = r));
    mountCard((v) => <TemplateEditorSheet template={templateById(v, 'family')} onClose={onClose} />, [mockupView()], {
      'POST /api/signin/templates/preview': () => json(preview()),
      'PUT /api/signin/templates/family': async () => {
        await held;
        return json(changed(mockupView()));
      },
    });
    await waitFor(() => expect(ed()).not.toBeNull());
    // The focus starts in Name, not on the close button.
    await waitFor(() => expect(document.activeElement).toBe(field('name')));

    fireEvent.change(field('name'), { target: { value: 'Family plus' } });
    await waitFor(() => expect(action('save').disabled).toBe(false));
    fireEvent.click(action('save'));
    await waitFor(() => expect(action('save').disabled).toBe(true));
    expect(action('cancel').disabled).toBe(true);
    fireEvent.click(action('cancel'));
    fireEvent.keyDown(document.activeElement || document.body, { key: 'Escape' });
    fireEvent.pointerDown(document.body);
    fireEvent.mouseDown(document.body);
    expect(onClose).not.toHaveBeenCalled();
    expect(ed()).not.toBeNull();

    letGo();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('a built-in has no Delete; a used one names its uses', async () => {
    stubWide(true);
    mountCard((v) => <TemplateEditorSheet template={templateById(v, 'passkey')} onClose={() => {}} />, [mockupView()], {
      'POST /api/signin/templates/preview': () => json(preview()),
    });
    await waitFor(() => expect(ed()).not.toBeNull());
    const sheet = hook('signin-editor');
    expect(screen.getByRole('heading', { name: 'Edit template: Passkey' })).toBeTruthy();
    expect(sheet.textContent).toContain('built-in · used by Nextcloud · Family, Immich');
    expect(sheet.textContent).toContain('Built-in: it can be edited and disabled, not deleted.');
    expect(action('delete')).toBeNull();
  });

  it('while impersonating no preview is sent: the saved score and sentence show; Save and Delete are off', async () => {
    stubWide(true);
    const view = withTemplate('pw-code', { score: { tenths: 14, reason: 'all of = the strongest part + 0.4: 1.4.' } });
    const saved = templateById(view, 'pw-code')!;
    const { calls } = mountCard((v) => <TemplateEditorSheet template={templateById(v, 'pw-code')} onClose={() => {}} />, [view], {
      'GET /api/session': () => json(makeSession({ impersonation: IMPERSONATING })),
      // The Hub's RefuseWhileImpersonated answer, should one be sent.
      'POST /api/signin/templates/preview': () =>
        new Response('not while you are signed in as someone else: Stop first\n', { status: 403 }),
    });
    await waitFor(() => expect(ed()).not.toBeNull());
    await waitFor(() => expect(hook('signin-editor').textContent).toContain('Read-only while impersonating'));
    // The saved values, from the view.
    expect(hook('signin-score').textContent).toBe('1.4 / 5');
    expect(hook('signin-reason').textContent).toBe(saved.score.reason);
    expect(hook('signin-sentence').textContent).toBe('A password, then an authenticator code.');
    expect(hook('signin-problem').textContent).toBe(saved.problem);
    expect(hook('signin-affects').textContent).toBe(
      "Read-only while impersonating: who it affects shows when you're signed in as yourself."
    );
    // An edit asks for nothing either.
    fireEvent.change(field('name'), { target: { value: 'Password and code 2' } });
    await new Promise((r) => setTimeout(r, 450));
    expect(previews(calls)).toEqual([]);
    expect(signinWrites(calls)).toEqual([]);
    expect(hook('signin-score').textContent).toBe('1.4 / 5');
    expect(action('save').disabled).toBe(true);
    expect(action('delete').disabled).toBe(true);
    expect(action('cancel').disabled).toBe(false);
    expect(screen.getAllByText('Read-only while impersonating')).toHaveLength(1);
    expect((await axe(document.body, AXE_RULES)).violations).toEqual([]);
  });
});
