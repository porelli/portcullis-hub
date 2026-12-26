/**
 * Plan 7g Task 4: adding a template repository (was index.html addSource):
 * Name and Git URL, Add POSTs {name, url} trimmed, the toast names the
 * source, the fields empty and everything is read again. Missing or
 * malformed fields send nothing; a refusal keeps both values. The typed
 * Git URL is a secret: after an add it is nowhere (DOM, storage, the
 * TanStack caches, toasts, the console), and pagehide empties it.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { useSourceSync, useSources } from '../../../lib/hub-settings/sources/queries';
import { AddSource } from './add-source';
import { axeClean, deferred, found, reads, renderSources, serveSources, writes } from './test-helpers';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

const nameEl = () => document.querySelector<HTMLInputElement>('#source-name')!;
const urlEl = () => document.querySelector<HTMLInputElement>('#source-url')!;
const addEl = () => document.querySelector<HTMLButtonElement>('[data-src-add]')!;
const type = (el: HTMLInputElement, v: string) => fireEvent.change(el, { target: { value: v } });

/** The section's reads, mounted so sourcesChanged's invalidations refetch them. */
function Readers() {
  useSources();
  useSourceSync();
  return null;
}

describe('<AddSource>', () => {
  it('add posts name and url, empties the fields, refreshes', async () => {
    const answer = deferred<Response>();
    const sent = serveSources({ routes: { 'POST /api/sources/add': () => answer.promise } });
    const { container } = renderSources(
      <>
        <Readers />
        <AddSource />
      </>
    );
    await waitFor(() => expect(reads(sent, '/api/sources')).toBe(1));
    await waitFor(() => expect(reads(sent, '/api/sources/sync')).toBe(1));
    expect(screen.getByRole('heading', { name: 'Add a template repository' })).toBeTruthy();
    expect(screen.getByLabelText('Name')).toBe(nameEl());
    expect(screen.getByLabelText('Git URL')).toBe(urlEl());
    expect(nameEl().placeholder).toBe('my-templates');
    expect(urlEl().placeholder).toBe('https://github.com/user/portcullis-templates.git');
    expect(urlEl().getAttribute('autocomplete')).toBe('off');
    expect(urlEl().getAttribute('spellcheck')).toBe('false');
    expect(urlEl().name).toBe('');
    expect(container.textContent).toContain('Each template directory needs a manifest.yaml and a compose.yml.');
    expect(addEl().textContent).toBe('Add');
    await axeClean(container);

    type(nameEl(), '  team ');
    type(urlEl(), ' https://git.example.org/team/templates.git ');
    fireEvent.click(addEl());
    await waitFor(() => expect(addEl().textContent).toBe('Adding…'));
    expect(addEl().disabled).toBe(true);
    expect(writes(sent)).toEqual([
      { method: 'POST', path: '/api/sources/add', body: { name: 'team', url: 'https://git.example.org/team/templates.git' } },
    ]);
    answer.resolve(json({ status: 'added' }));
    await screen.findByText('Source "team" added');
    expect(nameEl().value).toBe('');
    expect(urlEl().value).toBe('');
    expect(addEl().textContent).toBe('Add');
    // sourcesChanged: the list and the last sync are read again.
    await waitFor(() => expect(reads(sent, '/api/sources')).toBe(2));
    await waitFor(() => expect(reads(sent, '/api/sources/sync')).toBe(2));
  });

  it('missing or malformed fields send nothing; a refusal keeps them', async () => {
    const sent = serveSources({
      routes: { 'POST /api/sources/add': () => json({ error: 'source team already exists' }, 409) },
    });
    renderSources(<AddSource />);
    await found('#source-name');
    // Empty: the old check, inline.
    fireEvent.click(addEl());
    expect((await screen.findByRole('alert')).textContent).toBe('Name and URL are required.');
    type(nameEl(), 'team');
    fireEvent.click(addEl());
    expect(screen.getByRole('alert').textContent).toBe('Name and URL are required.');
    // Malformed: each field's words under it.
    type(nameEl(), 'Team!');
    type(urlEl(), 'not a url');
    fireEvent.click(addEl());
    await waitFor(() => expect(document.querySelector('#source-name-hint')?.textContent).toBe('Use lowercase letters, digits, - and _.'));
    expect(document.querySelector('#source-url-hint')?.textContent).toBe('An https://, http://, ssh:// or user@host:path URL.');
    expect(nameEl().getAttribute('aria-invalid')).toBe('true');
    expect(nameEl().getAttribute('aria-describedby')).toContain('source-name-hint');
    expect(urlEl().getAttribute('aria-invalid')).toBe('true');
    expect(writes(sent)).toEqual([]);
    // A refusal: under the form, the values stay.
    type(nameEl(), 'team');
    type(urlEl(), 'git@git.example.org:team/templates.git');
    fireEvent.click(addEl());
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('source team already exists'));
    expect(document.querySelector('#source-name-hint')).toBeNull();
    expect(writes(sent)).toHaveLength(1);
    expect(nameEl().value).toBe('team');
    expect(urlEl().value).toBe('git@git.example.org:team/templates.git');
    expect(addEl().disabled).toBe(false);
  });

  it('the URL leaves no trace', async () => {
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m));
    const sent = serveSources({ routes: { 'POST /api/sources/add': () => json({ status: 'added' }) } });
    const { client } = renderSources(<AddSource />);
    await found('#source-name');
    type(nameEl(), 'private');
    type(urlEl(), 'https://bob:tok@h/r.git');
    fireEvent.click(addEl());
    await screen.findByText('Source "private" added');
    expect(writes(sent)[0]!.body).toEqual({ name: 'private', url: 'https://bob:tok@h/r.git' });

    expect(document.body.innerHTML).not.toContain('tok');
    expect(document.body.textContent).not.toContain('tok');
    for (const el of document.querySelectorAll('input')) expect(el.value).not.toContain('tok');
    const stored = JSON.stringify([{ ...localStorage }, { ...sessionStorage }]);
    expect(stored).not.toContain('tok');
    expect(location.href).not.toContain('tok');
    const queries = client
      .getQueryCache()
      .getAll()
      .map((q) => ({ key: q.queryKey, state: q.state }));
    expect(JSON.stringify(queries)).not.toContain('tok');
    const mutations = client
      .getMutationCache()
      .getAll()
      .map((m) => ({ key: m.options.mutationKey, state: m.state }));
    expect(JSON.stringify(mutations)).not.toContain('tok');
    for (const spy of logs) expect(JSON.stringify(spy.mock.calls)).not.toContain('tok');

    // pagehide empties a typed URL (the name may stay).
    type(nameEl(), 'other');
    type(urlEl(), 'https://bob:tok2@h/r.git');
    fireEvent(window, new Event('pagehide'));
    await waitFor(() => expect(urlEl().value).toBe(''));
    expect(nameEl().value).toBe('other');
  });

  it('impersonating: Name, Git URL and Add are off with the reason and nothing is sent', async () => {
    const sent = serveSources({ impersonating: true, routes: { 'POST /api/sources/add': () => json({}) } });
    renderSources(<AddSource />);
    await found('#source-name');
    await waitFor(() => expect(addEl().disabled).toBe(true));
    expect(nameEl().disabled).toBe(true);
    expect(urlEl().disabled).toBe(true);
    // Said once; the fields and Add are all described by that one line.
    expect(screen.getAllByText(READ_ONLY_REASON)).toHaveLength(1);
    for (const el of [nameEl(), urlEl(), addEl()]) expect(el).toHaveAccessibleDescription(READ_ONLY_REASON);
    type(nameEl(), 'team');
    type(urlEl(), 'https://git.example.org/team/templates.git');
    fireEvent.submit(nameEl().form!);
    await new Promise((r) => setTimeout(r, 20));
    expect(writes(sent)).toEqual([]);
  });

  it('two submits in one tick send one POST', async () => {
    const answer = deferred<Response>();
    const sent = serveSources({ routes: { 'POST /api/sources/add': () => answer.promise } });
    renderSources(<AddSource />);
    await found('#source-name');
    type(nameEl(), 'team');
    type(urlEl(), 'https://git.example.org/team/templates.git');
    const form = nameEl().form!;
    // One act: both submits run before React re-renders (the same closure).
    act(() => {
      form.requestSubmit();
      form.requestSubmit();
    });
    await waitFor(() => expect(addEl().textContent).toBe('Adding…'));
    await new Promise((r) => setTimeout(r, 20));
    expect(writes(sent)).toHaveLength(1);
    answer.resolve(json({ status: 'added' }));
    await screen.findByText('Source "team" added');
    expect(writes(sent)).toHaveLength(1);
  });
});
