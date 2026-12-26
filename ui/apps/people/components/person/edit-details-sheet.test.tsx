/**
 * Plan 9b Task 4: Edit details (web/directory.js detailsFormHtml / saveUser).
 */
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { vi } from 'vitest';
import {
  IMPERSONATING,
  json,
  makeSession,
  mockApi,
  renderWithSession,
} from '../../../../packages/ui/test/session-fixture';
import { EditDetailsSheet } from './edit-details-sheet';
import { ALL, BOB, CAROL, FIELDS, SESSIONS, directory, findEl } from '../../test/person-fixtures';

const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('<EditDetailsSheet>', () => {
  it('fields by kind with data-field; save sends only what changed; a field refusal stays on its field', async () => {
    const puts: string[] = [];
    let detailsAnswer: () => Response = () => json({});
    mockApi({
      'GET /api/session': () => json(SESSIONS.alice),
      'GET /api/directory': () => json(directory('alice', [BOB(ALL)])),
      'PUT /api/directory/users/bob': async (r) => {
        puts.push('user ' + (await r.text()));
        return json({});
      },
      'PUT /api/directory/users/bob/details': async (r) => {
        puts.push('details ' + (await r.text()));
        return detailsAnswer();
      },
    });
    const closed: boolean[] = [];
    const user = userEvent.setup();
    renderWithSession(
      <EditDetailsSheet user={BOB(ALL)} fields={FIELDS} viewerAdmin open onOpenChange={(o) => closed.push(o)} />
    );
    const dlg = await screen.findByRole('dialog', { name: 'Edit details of bob' });
    expect(dlg).toHaveTextContent('Email, display name and the directory’s fields');
    expect(dlg.querySelector('#pu-email')).toHaveValue('bob@example.org');
    expect(dlg.querySelector('#pu-display')).toHaveValue('Bob Rossi');
    // Each kind: person (a picker), list (a select), multi list (checkboxes), text.
    expect(dlg.querySelector('[data-field="manager"] input')).toHaveValue('alice');
    expect(dlg.querySelector('select[data-field="city"]')).toHaveValue('Milan');
    expect(dlg.querySelectorAll('input[type="checkbox"][data-field="team"]')).toHaveLength(3);
    expect(dlg.querySelector<HTMLInputElement>('input[data-field="team"][value="family"]')!.checked).toBe(true);
    expect(dlg.querySelector('select[data-field="office"]')).not.toBeDisabled();
    expect(dlg.querySelector('input[data-field="phone"]')).toHaveValue('');
    expect(dlg).toHaveTextContent('No changes');
    expect((await axe(dlg, AXE_RULES)).violations).toEqual([]);

    // Two changes: a field and the display name.
    await user.selectOptions(dlg.querySelector('select[data-field="city"]')!, 'Lyon');
    await user.clear(dlg.querySelector('#pu-display')!);
    await user.type(dlg.querySelector('#pu-display')!, 'Bob R.');
    expect(dlg).toHaveTextContent('2 changes');

    // The details are refused with a field: inline under it.
    detailsAnswer = () => json({ error: 'not allowed: city is out of range', field: 'city' }, 403);
    await user.click(dlg.querySelector<HTMLElement>('[data-act="save-user"]')!);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('not allowed: city is out of range');
    expect(alert.id).toBe('pu-err-city');
    expect(puts).toEqual(['user {"display_name":"Bob R."}', 'details {"attrs":{"city":["Lyon"]}}']);
    expect(closed).toEqual([]);

    // Accepted: only the details again would go; it closes.
    detailsAnswer = () => json({});
    await user.click(dlg.querySelector<HTMLElement>('[data-act="save-user"]')!);
    await waitFor(() => expect(closed).toEqual([false]));
  });

  it('a person with no email can be renamed: the body has no email', async () => {
    const puts: string[] = [];
    const noEmail = { ...BOB(ALL), email: '', email_verified: false };
    mockApi({
      'GET /api/session': () => json(SESSIONS.alice),
      'GET /api/directory': () => json(directory('alice', [noEmail])),
      'PUT /api/directory/users/bob': async (r) => {
        puts.push(await r.text());
        return json({});
      },
    });
    const closed: boolean[] = [];
    const user = userEvent.setup();
    renderWithSession(
      <EditDetailsSheet user={noEmail} fields={FIELDS} viewerAdmin open onOpenChange={(o) => closed.push(o)} />
    );
    const dlg = await screen.findByRole('dialog', { name: 'Edit details of bob' });
    await user.clear(dlg.querySelector('#pu-display')!);
    await user.type(dlg.querySelector('#pu-display')!, 'Bob R.');
    await user.click(dlg.querySelector<HTMLElement>('[data-act="save-user"]')!);
    await waitFor(() => expect(closed).toEqual([false]));
    expect(puts).toEqual(['{"display_name":"Bob R."}']);
  });

  it('a delegate: admin-only fields disabled with the note; a forged can still meets the server', async () => {
    mockApi({
      'GET /api/session': () => json(SESSIONS.dana),
      'GET /api/directory': () => json(directory('dana', [CAROL(ALL)])),
      'PUT /api/directory/users/carol/details': () =>
        new Response('not allowed: you may not change carol', {
          status: 403,
          headers: { 'Content-Type': 'text/plain' },
        }),
    });
    const user = userEvent.setup();
    renderWithSession(
      <EditDetailsSheet user={CAROL(ALL)} fields={FIELDS} viewerAdmin={false} open onOpenChange={() => {}} />
    );
    const dlg = await screen.findByRole('dialog', { name: 'Edit details of carol' });
    const office = dlg.querySelector('select[data-field="office"]')!;
    expect(office).toBeDisabled();
    expect(office.getAttribute('aria-describedby')).toBe('pu-f-office-note');
    expect(dlg.querySelector('#pu-f-office-note')).toHaveTextContent('Only admins change it.');
    await user.type(dlg.querySelector('input[data-field="phone"]')!, '555');
    await user.click(dlg.querySelector<HTMLElement>('[data-act="save-user"]')!);
    // No field named: the refusal sits at the sheet's foot.
    expect(await screen.findByRole('alert')).toHaveTextContent('not allowed: you may not change carol');
  });

  it('impersonating: Save is disabled', async () => {
    mockApi({
      'GET /api/session': () => json(makeSession({ ...SESSIONS.alice, impersonation: IMPERSONATING })),
      'GET /api/directory': () => json(directory('alice', [BOB(ALL)])),
    });
    renderWithSession(<EditDetailsSheet user={BOB(ALL)} fields={FIELDS} viewerAdmin open onOpenChange={() => {}} />);
    await screen.findByRole('dialog');
    const save = await findEl(document.body, '[data-act="save-user"]');
    await waitFor(() => expect(save).toBeDisabled());
  });
});
