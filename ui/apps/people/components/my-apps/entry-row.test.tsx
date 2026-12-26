/**
 * Plan 9f Task 3: a value the caller enters (web/myapps.js entryHtml and
 * entryAction): the control by type with its constraints, Save and Clear
 * with their bodies and status line, and a refusal inline.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { EntryRow } from './entry-row';
import { AXE_RULES, entry, json, renderPeople, serve } from './test-fixtures';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const row = (e: Parameters<typeof EntryRow>[0]['e'], appID = 'nextcloud-family') =>
  renderPeople(
    <dl>
      <EntryRow appID={appID} e={e} />
    </dl>
  );

const sessionRead = () => waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());

describe('<EntryRow>', () => {
  it('controls by type with their constraints', async () => {
    serve({});
    const text = row(entry({ value: '@bob:example.org' }));
    await sessionRead();
    const r = text.container.querySelector<HTMLElement>('[data-ma-entry]')!;
    expect(r.getAttribute('data-ma-app')).toBe('nextcloud-family');
    expect(r.getAttribute('data-ma-key')).toBe('matrix_id');
    const input = r.querySelector<HTMLInputElement>('[data-ma-input]')!;
    expect(input.id).toBe('ma-in-nextcloud-family-matrix_id');
    expect(input.getAttribute('data-ma-type')).toBe('text');
    expect(input.type).toBe('text');
    expect(input.value).toBe('@bob:example.org');
    expect(input.getAttribute('pattern')).toBe('(?:@[a-z]+:example\\.org)');
    expect(input.getAttribute('maxlength')).toBe('64');
    expect(input.getAttribute('autocomplete')).toBe('off');
    expect(input.getAttribute('spellcheck')).toBe('false');
    expect(screen.getByLabelText('Your Matrix id')).toBe(input);
    expect(r.textContent).toContain('So people can find you in Talk.');
    expect(r.textContent).toContain('Must be yours: no two people of this app can register the same value.');
    expect((await axe(text.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    row(
      entry({
        key: 'size',
        label: 'Household size',
        unique: false,
        input: { type: 'int', min: 1, max: 20, unit: 'people' },
        value: 4,
      })
    );
    await sessionRead();
    const n = screen.getByLabelText('Household size') as HTMLInputElement;
    expect(n.type).toBe('number');
    expect(n.getAttribute('data-ma-type')).toBe('int');
    expect(n.min).toBe('1');
    expect(n.max).toBe('20');
    expect(n.value).toBe('4');
    expect(screen.getByText('people')).toBeTruthy();
    cleanup();

    const sel = row(
      entry({
        key: 'lang',
        label: 'Language',
        input: {
          type: 'enum',
          options: [
            { value: 'en', label: 'English' },
            { value: 'it', label: 'Italiano' },
          ],
        },
        value: 'it',
      })
    );
    await sessionRead();
    const s = screen.getByLabelText('Language') as HTMLSelectElement;
    expect(s.tagName).toBe('SELECT');
    expect(s.getAttribute('data-ma-type')).toBe('enum');
    expect([...s.options].map((o) => o.textContent)).toEqual(['— choose —', 'English', 'Italiano']);
    expect(s.value).toBe('it');
    expect((await axe(sel.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    row(entry({ key: 'b', label: 'Newsletter', input: { type: 'bool' }, value: true }));
    await sessionRead();
    const b = screen.getByLabelText('Newsletter') as HTMLInputElement;
    expect(b.type).toBe('checkbox');
    expect(b.checked).toBe(true);
    cleanup();

    // Not set: Clear is off.
    row(entry());
    await sessionRead();
    expect(screen.getByRole('button', { name: 'Clear' })).toBeDisabled();
    expect(document.querySelector('[data-ma-status]')!.textContent).toBe('Not set');
  });

  it('Save and Clear: the bodies, the status, the inline refusal', async () => {
    let refuse = false;
    const api = serve({
      'PUT /api/me/apps/nextcloud-family/values/matrix_id': async (req) => {
        if (refuse) return new Response('already registered by another person', { status: 409 });
        const { value } = (await req.json()) as { value: string };
        return json(entry({ value, updated_at: '2026-12-20T10:00:00Z' }));
      },
      'DELETE /api/me/apps/nextcloud-family/values/matrix_id': () => new Response(null, { status: 204 }),
      'PUT /api/me/apps/mealie/values/size': () => json({}),
    });
    row(entry());
    await sessionRead();
    const input = screen.getByLabelText('Your Matrix id');
    fireEvent.change(input, { target: { value: '@bob:example.org' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(document.querySelector('[data-ma-status]')!.textContent).toBe('Saving…');
    // A second click while busy sends nothing more.
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(document.querySelector('[data-ma-status]')!.textContent).toBe(
        'Saved 20 Dec · the app picks it up within about a minute'
      )
    );
    expect(api.writes()).toEqual([
      { method: 'PUT', path: '/api/me/apps/nextcloud-family/values/matrix_id', body: '{"value":"@bob:example.org"}' },
    ]);
    expect(screen.getByRole('button', { name: 'Clear' })).toBeEnabled();

    // The Hub's refusal, as its text under the field.
    refuse = true;
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('already registered by another person');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();

    // Clear: DELETE, then unset.
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(document.querySelector('[data-ma-status]')!.textContent).toBe('Cleared · Not set'));
    expect(api.writes().at(-1)).toEqual({
      method: 'DELETE',
      path: '/api/me/apps/nextcloud-family/values/matrix_id',
      body: '',
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect((screen.getByLabelText('Your Matrix id') as HTMLInputElement).value).toBe('');
    cleanup();

    // "three" in an int: the whole-number error and no request.
    const before = api.writes().length;
    row(entry({ key: 'size', label: 'Household size', input: { type: 'int' }, value: null }), 'mealie');
    await sessionRead();
    fireEvent.change(screen.getByLabelText('Household size'), { target: { value: 'three' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert').textContent).toBe('Enter a whole number, or Clear to remove your value.');
    expect(api.writes().length).toBe(before);
    // Enter in the field saves too.
    fireEvent.keyDown(screen.getByLabelText('Household size'), { key: 'Enter' });
    expect(api.writes().length).toBe(before);
  });

  it('impersonating: Save and Clear are off with the reason', async () => {
    serve({}, { imp: true });
    const { container } = row(entry({ value: 'x' }));
    await waitFor(() => expect(screen.getAllByText(READ_ONLY_REASON).length).toBeGreaterThan(0));
    const r = container.querySelector<HTMLElement>('[data-ma-entry]')!;
    expect(within(r).getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(within(r).getByRole('button', { name: 'Clear' })).toBeDisabled();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
