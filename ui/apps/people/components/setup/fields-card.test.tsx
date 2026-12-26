/**
 * Plan 9d Task 3: Setup's Fields card (the old renderSetup fields table,
 * saveField): rows with their hooks, Save on only when the row changes,
 * only the changed keys sent, two dirty rows kept apart through a refetch
 * with the leave guard asking, and the phone's cards.
 */
import { describe, it, expect, afterEach, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { json } from '../../../../packages/ui/test/session-fixture';
import { dirView, FIELDS } from '../../test/dir-fixture';
import { AXE, renderSetup, serveSetup, stubWide } from '../../test/setup-harness';
import { FieldsCard } from './fields-card';
import { useDirectory } from '@portcullis/ui';
import type { DirField } from '../../lib/setup/fields';

vi.mock('next/navigation', () => ({
  usePathname: () => '/setup/',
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

/** The card over the live directory read (as SetupPage feeds it). */
function Live() {
  const q = useDirectory();
  if (!q.data) return null;
  return <FieldsCard fields={(q.data.fields || []) as DirField[]} />;
}

const row = (name: string) => document.querySelector(`tr[data-fieldrow="${name}"]`) as HTMLElement;
const saveOf = (name: string) => within(row(name)).getByRole('button', { name: 'Save' });

describe('FieldsCard', () => {
  it('rows with hooks; Save on when the row changes', async () => {
    let fields = FIELDS;
    const api = serveSetup(
      {
        'PUT /api/directory/fields/phone': () => {
          fields = fields.map((f) => (f.name === 'phone' ? { ...f, admin_only: true } : f));
          return json({ status: 'saved' });
        },
      },
      { view: () => dirView({ fields }) }
    );
    const r = renderSetup(<Live />);
    await screen.findByRole('heading', { level: 2, name: 'Fields' });
    expect(r.container.querySelector('#pd-fields-h')).toHaveTextContent('Fields');
    expect(r.container.querySelectorAll('tr[data-fieldrow]')).toHaveLength(5);
    expect(saveOf('phone')).toHaveAttribute('data-act', 'field-save');
    expect(saveOf('phone')).toBeDisabled();
    expect(within(row('phone')).getByRole('button', { name: 'Delete…' })).toHaveAttribute('data-act', 'field-delete');
    // Values only for list fields.
    expect(within(row('city')).getByRole('textbox', { name: 'Values of city (one per line)' })).toHaveValue(
      'Milan\nLyon\nOslo'
    );
    expect(within(row('phone')).queryByRole('textbox', { name: /Values of/ })).toBeNull();
    expect((await axe(r.container, AXE)).violations).toEqual([]);

    await userEvent.click(screen.getByRole('checkbox', { name: 'phone is admin-only' }));
    expect(saveOf('phone')).toBeEnabled();
    await userEvent.click(saveOf('phone'));
    expect(await screen.findByText('Field phone saved')).toBeInTheDocument();
    expect(api.writes()).toEqual([{ method: 'PUT', path: '/api/directory/fields/phone', body: { admin_only: true } }]);
    await waitFor(() => expect(saveOf('phone')).toBeDisabled());
    expect(screen.getByRole('checkbox', { name: 'phone is admin-only' })).toBeChecked();

    // A blank label keeps Save off, with the reason.
    await userEvent.clear(screen.getByRole('textbox', { name: 'Label of city' }));
    expect(saveOf('city')).toBeDisabled();
    expect(row('city')).toHaveTextContent('A label is needed.');
  });

  it('two dirty rows: one saved, the other kept', async () => {
    let fields = FIELDS;
    const api = serveSetup(
      {
        'PUT /api/directory/fields/phone': () => {
          fields = fields.map((f) => (f.name === 'phone' ? { ...f, admin_only: true } : f));
          return json({ status: 'saved' });
        },
        'PUT /api/directory/fields/city': () => json({ status: 'saved' }),
      },
      { view: () => dirView({ fields }) }
    );
    const r = renderSetup(
      <>
        <Live />
        <a href="/org/">Org chart</a>
      </>
    );
    await screen.findByRole('heading', { level: 2, name: 'Fields' });
    await userEvent.click(screen.getByRole('checkbox', { name: 'phone is admin-only' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Values of city (one per line)' }), '\nParis');
    expect(saveOf('phone')).toBeEnabled();
    expect(saveOf('city')).toBeEnabled();

    await userEvent.click(saveOf('phone'));
    await screen.findByText('Field phone saved');
    expect(api.writes()).toEqual([{ method: 'PUT', path: '/api/directory/fields/phone', body: { admin_only: true } }]);
    // The refetch didn't touch city's draft.
    await waitFor(() => expect(saveOf('phone')).toBeDisabled());
    expect(screen.getByRole('textbox', { name: 'Values of city (one per line)' })).toHaveValue(
      'Milan\nLyon\nOslo\nParis'
    );
    expect(saveOf('city')).toBeEnabled();

    // Another refetch (focus, another tab's write) keeps it too.
    await act(async () => {
      await r.client.invalidateQueries({ queryKey: ['directory'] });
    });
    expect(screen.getByRole('textbox', { name: 'Values of city (one per line)' })).toHaveValue(
      'Milan\nLyon\nOslo\nParis'
    );

    // Leaving asks ("Leave Setup?"); Stay keeps the page.
    await userEvent.click(screen.getByRole('link', { name: 'Org chart' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByRole('heading', { name: 'Leave Setup?' })).toBeInTheDocument();
    await userEvent.click(within(dlg).getByRole('button', { name: 'Stay' }));
    expect(saveOf('city')).toBeEnabled();

    // Saving city sends only its values.
    await userEvent.click(saveOf('city'));
    await screen.findByText('Field city saved');
    expect(api.writes()[1]).toEqual({
      method: 'PUT',
      path: '/api/directory/fields/city',
      body: { values: ['Milan', 'Lyon', 'Oslo', 'Paris'] },
    });
  });

  it('a refusal sits under its row', async () => {
    serveSetup({
      'PUT /api/directory/fields/city': () =>
        new Response('cannot remove list values: used in rules of users_nextcloud-family', { status: 409 }),
    });
    renderSetup(<Live />);
    await screen.findByRole('heading', { level: 2, name: 'Fields' });
    const values = screen.getByRole('textbox', { name: 'Values of city (one per line)' });
    await userEvent.clear(values);
    await userEvent.type(values, 'Lyon');
    await userEvent.click(saveOf('city'));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('cannot remove list values: used in rules of users_nextcloud-family');
    // The draft stays, and so does Save.
    expect(values).toHaveValue('Lyon');
    expect(saveOf('city')).toBeEnabled();
  });

  it('phone: cards with Edit and Delete', async () => {
    stubWide(false);
    serveSetup();
    const r = renderSetup(<Live />);
    await screen.findByRole('heading', { level: 2, name: 'Fields' });
    expect(r.container.querySelector('table')).toBeNull();
    const cards = r.container.querySelectorAll('li[data-fieldrow]');
    expect(cards).toHaveLength(5);
    const office = r.container.querySelector('li[data-fieldrow="office"]') as HTMLElement;
    expect(office).toHaveTextContent('office · Office');
    expect(office).toHaveTextContent('values: milan, remote');
    expect(office).toHaveTextContent('not shared · admin-only');
    expect(within(office).getByText('admin-only').tagName).toBe('B');
    const team = r.container.querySelector('li[data-fieldrow="team"]') as HTMLElement;
    expect(team).toHaveTextContent('several values · shared with apps');
    for (const c of cards) {
      expect(within(c as HTMLElement).getByRole('button', { name: 'Edit…' }).style.minHeight).toBe('var(--pc-touch)');
      expect(within(c as HTMLElement).getByRole('button', { name: 'Delete…' })).toHaveAttribute(
        'data-act',
        'field-delete'
      );
    }
    await userEvent.click(within(office).getByRole('button', { name: 'Edit…' }));
    const sheet = await screen.findByRole('dialog', { name: 'Edit office' });
    expect(within(sheet).getByLabelText('Name')).toHaveValue('office');
    expect((await axe(r.container, AXE)).violations).toEqual([]);
  });
});
