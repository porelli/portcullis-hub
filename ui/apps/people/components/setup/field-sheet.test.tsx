/**
 * Plan 9d Task 4: the New field sheet (the old new-field form and
 * createField) and its edit mode: ids, the kind rules, the POST body, a
 * refusal under its input, only the changes sent.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { json } from '../../../../packages/ui/test/session-fixture';
import { FIELDS } from '../../test/dir-fixture';
import { AXE, renderSetup, serveSetup, stubWide } from '../../test/setup-harness';
import { FieldSheet } from './field-sheet';

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('FieldSheet', () => {
  it('ids, kind rules and the POST body', async () => {
    const api = serveSetup({ 'POST /api/directory/fields': () => json({ status: 'created' }) });
    const onClose = vi.fn();
    renderSetup(<FieldSheet mode="new" onClose={onClose} />);
    const sheet = await screen.findByRole('dialog', { name: 'New field' });
    expect(sheet).toHaveTextContent('Describes people; everyone signed in can see it');
    const form = sheet.querySelector('form[data-form="new-field"]')!;
    expect(form).not.toBeNull();
    for (const id of ['nf-name', 'nf-label', 'nf-kind']) expect(form.querySelector(`#${id}`)).not.toBeNull();
    expect(within(sheet).getByText('Lowercase letters, digits and _. It can’t change later.')).toBeInTheDocument();
    // Free text: no Values.
    expect(form.querySelector('#nf-values')).toBeNull();
    const kind = within(sheet).getByLabelText('Kind') as HTMLSelectElement;
    expect([...kind.options].map((o) => o.textContent)).toEqual([
      'free text',
      'list (values you maintain)',
      'person (e.g. manager)',
    ]);
    const several = within(sheet).getByRole('checkbox', { name: 'Several values' });
    const share = within(sheet).getByRole('checkbox', { name: 'Share with apps' });
    expect(share).toBeChecked();
    // Person: Several values unticked and locked, with the reason; no Values.
    await userEvent.click(several);
    expect(several).toBeChecked();
    await userEvent.selectOptions(kind, 'person');
    expect(several).not.toBeChecked();
    expect(several).toBeDisabled();
    expect(within(sheet).getByText('Not for a person field.')).toBeInTheDocument();
    expect(form.querySelector('#nf-values')).toBeNull();
    // List: Values, one per line.
    await userEvent.selectOptions(kind, 'list');
    expect(several).toBeEnabled();
    const values = form.querySelector('#nf-values') as HTMLTextAreaElement;
    expect(values).not.toBeNull();
    expect(within(sheet).getByText('One per line.')).toBeInTheDocument();
    expect((await axe(sheet, AXE)).violations).toEqual([]);

    await userEvent.type(within(sheet).getByLabelText('Name'), 'city');
    await userEvent.type(within(sheet).getByLabelText('Label'), 'City');
    await userEvent.type(values, 'Milan\n\nLyon ');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Add field' }));
    expect(await screen.findByText('Field city added')).toBeInTheDocument();
    expect(api.writes()).toEqual([
      {
        method: 'POST',
        path: '/api/directory/fields',
        body: {
          name: 'city',
          label: 'City',
          kind: 'list',
          multi: false,
          share_with_apps: true,
          admin_only: false,
          values: ['Milan', 'Lyon'],
        },
      },
    ]);
    expect(onClose).toHaveBeenCalled();
  });

  it('a field error sits under its input', async () => {
    serveSetup({
      'POST /api/directory/fields': () =>
        json({ error: 'name must be lowercase', field: 'name', code: 'invalid' }, 400),
    });
    const onClose = vi.fn();
    renderSetup(<FieldSheet mode="new" onClose={onClose} />);
    const sheet = await screen.findByRole('dialog', { name: 'New field' });
    await userEvent.type(within(sheet).getByLabelText('Name'), 'City');
    await userEvent.type(within(sheet).getByLabelText('Label'), 'City');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Add field' }));
    const alert = await within(sheet).findByRole('alert');
    expect(alert).toHaveTextContent('name must be lowercase');
    const name = within(sheet).getByLabelText('Name');
    expect(name.getAttribute('aria-describedby')).toContain(alert.id);
    expect(name).toHaveAttribute('aria-invalid', 'true');
    // Under the Name input, not at the top.
    expect(name.parentElement!.contains(alert)).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'New field' })).toBeInTheDocument();
    cleanup();

    // A text refusal (the directory's own) goes at the top.
    serveSetup({ 'POST /api/directory/fields': () => new Response('field "city" already exists', { status: 409 }) });
    renderSetup(<FieldSheet mode="new" onClose={onClose} />);
    const again = await screen.findByRole('dialog', { name: 'New field' });
    await userEvent.type(within(again).getByLabelText('Name'), 'city');
    await userEvent.click(within(again).getByRole('button', { name: 'Add field' }));
    const top = await within(again).findByRole('alert');
    expect(top).toHaveTextContent('field "city" already exists');
    expect(again.querySelector('form')!.firstElementChild).toBe(top);
  });

  it('edit mode: name and kind read-only, only changes sent', async () => {
    const api = serveSetup({ 'PUT /api/directory/fields/city': () => json({ status: 'saved' }) });
    const onClose = vi.fn();
    renderSetup(<FieldSheet mode="edit" field={FIELDS[1]!} onClose={onClose} />);
    const sheet = await screen.findByRole('dialog', { name: 'Edit city' });
    expect(sheet.querySelector('form[data-form="new-field"]')).not.toBeNull();
    expect(within(sheet).getByLabelText('Name')).toHaveAttribute('readonly');
    expect(within(sheet).getByLabelText('Name')).toHaveValue('city');
    expect(within(sheet).getByLabelText('Kind')).toHaveAttribute('readonly');
    expect(within(sheet).getByLabelText('Kind')).toHaveValue('list (values you maintain)');
    expect(within(sheet).getByLabelText('Values')).toHaveValue('Milan\nLyon\nOslo');
    const save = within(sheet).getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    await userEvent.click(within(sheet).getByRole('checkbox', { name: 'Admin-only' }));
    expect(save).toBeEnabled();
    // A blank label keeps Save off.
    await userEvent.clear(within(sheet).getByLabelText('Label'));
    expect(save).toBeDisabled();
    expect(sheet).toHaveTextContent('A label is needed.');
    await userEvent.type(within(sheet).getByLabelText('Label'), 'City');
    expect((await axe(sheet, AXE)).violations).toEqual([]);
    await userEvent.click(save);
    expect(await screen.findByText('Field city saved')).toBeInTheDocument();
    expect(api.writes()).toEqual([{ method: 'PUT', path: '/api/directory/fields/city', body: { admin_only: true } }]);
    expect(onClose).toHaveBeenCalled();
  });

  it('full screen on a phone', async () => {
    stubWide(false);
    serveSetup();
    renderSetup(<FieldSheet mode="new" onClose={() => {}} />);
    const sheet = await screen.findByRole('dialog', { name: 'New field' });
    expect(sheet.className).toContain('h-dvh');
  });
});
