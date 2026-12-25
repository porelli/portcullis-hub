/**
 * Plan 7d Task 3: <UnwireDialog> (the mockup's, replacing the old
 * PortcullisMailProvider.unwire confirm): drain first or stop now, Cancel
 * focused, the red Unwire PUTs {wired: false, drain}; a refusal stays in
 * the dialog.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { UnwireDialog } from './unwire-dialog';
import { AXE_RULES, stubWide, type Sent } from '../../../test/test-render';
import { renderPage, servePage } from '../../../test/instance-render';
import { countsInvalidated, seedCounts } from '../../../test/signin-cards';
import { json, type Route } from '../../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/settings',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

const PUT = 'PUT /api/instances/stalwart/mail-provider';
const ACCEPTED = {
  op_id: 'op-1',
  op: 'mail.unwire',
  instance: 'stalwart',
  poll: '/api/instances/stalwart/op?op_id=op-1',
  warning: '',
};

function serve(put: Route = () => json(ACCEPTED, 202)): Sent[] {
  return servePage({
    routes: { [PUT]: put, 'GET /api/nav-counts': () => json({}), 'GET /api/mail/settings': () => json({}) },
  });
}

function mount(onClose = vi.fn()) {
  const r = renderPage(<UnwireDialog from="stalwart" label="<b>Stalwart</b>" onClose={onClose} />);
  return { ...r, onClose };
}

const writes = (sent: Sent[]) => sent.filter((s) => s.method !== 'GET');

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('<UnwireDialog>', () => {
  it('drain or stop now, then PUT {wired:false, drain}', async () => {
    let sent = serve();
    const { container, onClose } = mount();
    const dlg = await screen.findByRole('dialog', { name: 'Unwire <b>Stalwart</b> as the mail server?' });
    expect(dlg.querySelector('b')).toBeNull();
    expect(dlg).toHaveTextContent('Every mail password is voided.');
    const drain = within(dlg).getByRole('radio', { name: /Drain first/ });
    const now = within(dlg).getByRole('radio', { name: /Stop now/ });
    expect(drain).toBeChecked();
    expect(now).not.toBeChecked();
    expect(drain.closest('label')).toHaveTextContent(
      "Every mail domain drains first (up to 7 days, the MTA-STS max_age); the provider stops once they're all off."
    );
    expect(now.closest('label')).toHaveTextContent('Mail stops at once: senders may bounce.');
    const cancel = within(dlg).getByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(cancel).toHaveFocus());
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    // Cancel sends nothing.
    await userEvent.click(cancel);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(writes(sent)).toEqual([]);
    cleanup();

    // Drain first (the default).
    sent = serve();
    const a = mount();
    seedCounts(a.client);
    let d = await screen.findByRole('dialog');
    await userEvent.click(within(d).getByRole('button', { name: 'Unwire' }));
    await waitFor(() =>
      expect(writes(sent)).toEqual([
        {
          method: 'PUT',
          path: '/api/instances/stalwart/mail-provider',
          query: '',
          body: { wired: false, drain: true },
        },
      ])
    );
    expect(await screen.findByText('Unwiring stalwart…')).toBeTruthy();
    await waitFor(() => expect(a.onClose).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(countsInvalidated(a.client)).toBe(true));
    cleanup();

    // Stop now.
    sent = serve();
    mount();
    d = await screen.findByRole('dialog');
    await userEvent.click(within(d).getByRole('radio', { name: /Stop now/ }));
    await userEvent.click(within(d).getByRole('button', { name: 'Unwire' }));
    await waitFor(() =>
      expect(writes(sent)).toEqual([
        {
          method: 'PUT',
          path: '/api/instances/stalwart/mail-provider',
          query: '',
          body: { wired: false, drain: false },
        },
      ])
    );
  });

  it('a refusal stays in the dialog', async () => {
    serve(() => json({ error: 'a switch is running: try again when it ends' }, 409));
    const { onClose, container, client } = mount();
    seedCounts(client);
    const d = await screen.findByRole('dialog');
    await userEvent.click(within(d).getByRole('radio', { name: /Stop now/ }));
    await userEvent.click(within(d).getByRole('button', { name: 'Unwire' }));
    expect(await within(d).findByRole('alert')).toHaveTextContent('a switch is running: try again when it ends');
    expect(onClose).not.toHaveBeenCalled();
    // The PUT went out: the refusal still ends with invalidateMail (the Settings counts too).
    await waitFor(() => expect(countsInvalidated(client)).toBe(true));
    // The choice is kept.
    expect(within(d).getByRole('radio', { name: /Stop now/ })).toBeChecked();
    expect(within(d).getByRole('button', { name: 'Unwire' })).not.toBeDisabled();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
