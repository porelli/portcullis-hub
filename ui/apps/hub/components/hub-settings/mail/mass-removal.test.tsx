/**
 * Plan 7d Task 6: the mass-removal guard (the old settingsHtml's
 * data-mail-pending and confirm-removal; TestSettingsMailPanel's pending
 * case): who is waiting (as text, Review Focus 4), the typed phrase, then
 * the fresh sign-in inside the click and the POST (Review Focus 1).
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { MailPendingView } from '@portcullis/api';
import { READ_ONLY_REASON, cancelFreshAuth } from '@portcullis/ui';
import { MassRemoval, REMOVAL_CONFIRMED, REMOVAL_DONE, type MassRemovalProps } from './mass-removal';
import { AXE_RULES, stubWide, type Sent } from '../../../test/test-render';
import { renderPage, servePage } from '../../../test/instance-render';
import { countsInvalidated, refusal, seedCounts } from '../../../test/signin-cards';
import { FA, fakePopup } from '../../ssh/test-helpers';
import { IMPERSONATING, json, makeSession, type Route } from '../../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/settings',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

const POST = 'POST /api/mail/confirm-removal';

const pending = (over: Partial<MailPendingView> = {}): MailPendingView => ({
  since: '2026-11-15T09:00:00Z',
  confirmed: false,
  confirm_phrase: 'remove 2 mailboxes',
  accounts: [
    { username: 'alice', uuid: 'u-1', revoked: true },
    { username: 'bob<x>', uuid: 'u-2', revoked: false },
  ],
  ...over,
});

function serve(routes: Record<string, Route> = {}, impersonating = false): Sent[] {
  return servePage({
    session: makeSession({ fresh_auth: FA, ...(impersonating ? { impersonation: IMPERSONATING } : {}) }),
    routes: {
      'GET /api/nav-counts': () => json({}),
      'GET /api/mail/settings': () => json({}),
      [POST]: () => json({ ok: true }),
      ...routes,
    },
  });
}

const box = () => document.querySelector<HTMLElement>('[data-mail-pending]')!;
const go = () => document.querySelector<HTMLButtonElement>('[data-mail-act="confirm-removal"]')!;
const phrase = () => document.querySelector<HTMLInputElement>('[data-mail-removal-phrase]')!;
const writes = (sent: Sent[]) => sent.filter((s) => s.method !== 'GET');

beforeEach(() => stubWide(true));
afterEach(() => {
  cancelFreshAuth();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('<MassRemoval>', () => {
  it('pending: who, phrase gate, uuids, then fresh and POST', async () => {
    const { open, answer } = fakePopup();
    let answerPost: () => Response = () => refusal(409, 'the removal changed: reload');
    const sent = serve({ [POST]: () => answerPost() });
    const { container, client } = renderPage(<MassRemoval pr={pending()} freshAuth={FA} />);
    seedCounts(client);
    await waitFor(() => expect(box()).not.toBeNull());
    const b = box();
    expect(b).toHaveTextContent('Removing 2 mailboxes at once waits for your confirmation');
    expect(b).toHaveTextContent(
      "alice (mail passwords revoked), bob<x> (revoking failed: retrying). Their mailboxes stay until you confirm. If they shouldn't have left mail_users, add them back instead."
    );
    // Usernames are text, never markup.
    expect(b.querySelector('x')).toBeNull();

    const form = q(b, '[data-mail-removal]');
    expect(form).toHaveTextContent('Type remove 2 mailboxes to confirm');
    expect(form).toHaveTextContent('Full administrators only, then a fresh sign-in. Never through an AI assistant.');
    const input = phrase();
    expect(within(form).getByRole('textbox', { name: 'Confirmation phrase' })).toBe(input);
    expect(input).toHaveAttribute('autocomplete', 'off');
    const btn = go();
    expect(btn).toHaveAttribute('data-mail-phrase', 'remove 2 mailboxes');
    expect(btn).toHaveAttribute('data-mail-uuids', 'u-1,u-2');
    expect(btn).toHaveTextContent('Remove the mailboxes');
    expect(btn.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(btn).toBeDisabled();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // The phrase gate: off until the trimmed phrase matches.
    await userEvent.type(input, 'remove 2 mailbox');
    expect(btn).toBeDisabled();
    await userEvent.type(input, 'es ');
    expect(btn).not.toBeDisabled();

    // Cancelled: nothing sent, the phrase kept, nothing shown.
    fireEvent.click(btn);
    expect(open).toHaveBeenCalledTimes(1);
    act(() => cancelFreshAuth());
    await waitFor(() => expect(btn.hasAttribute('aria-disabled')).toBe(false));
    expect(writes(sent)).toEqual([]);
    expect(input).toHaveValue('remove 2 mailboxes ');
    expect(within(b).queryByRole('alert')).toBeNull();

    // A refusal stays inline and keeps the phrase.
    fireEvent.click(btn);
    expect(open).toHaveBeenCalledTimes(2);
    await act(() => answer('code-1'));
    await waitFor(() => expect(within(b).getByRole('alert')).toHaveTextContent('the removal changed: reload'));
    expect(input).toHaveValue('remove 2 mailboxes ');
    expect(writes(sent)).toEqual([
      {
        method: 'POST',
        path: '/api/mail/confirm-removal',
        query: '',
        body: {
          accounts: ['u-1', 'u-2'],
          confirm: 'remove 2 mailboxes',
          code: 'code-1',
          code_verifier: expect.any(String),
          nonce: expect.any(String),
        },
      },
    ]);
    await waitFor(() => expect(countsInvalidated(client)).toBe(true));

    // An expired proof: <FreshNote>, whose retry opens a new window from its click.
    answerPost = () => refusal(403, 'A fresh sign-in is required.', 'fresh_auth_required');
    fireEvent.click(btn);
    await act(() => answer('code-2'));
    const retry = await within(b).findByRole('button', { name: 'Confirm with a fresh sign-in' });
    answerPost = () => json({ ok: true });
    seedCounts(client);
    fireEvent.click(retry);
    expect(open).toHaveBeenCalledTimes(4);
    await act(() => answer('code-3'));
    expect(await screen.findAllByText(REMOVAL_DONE)).not.toHaveLength(0);
    expect(REMOVAL_DONE).toBe('Confirmed: the mailboxes are removed with the next update.');
    await waitFor(() => expect(countsInvalidated(client)).toBe(true));
    expect(writes(sent)).toHaveLength(3);
  });

  it('a blocked pop-up or no fresh sign-in sends nothing', async () => {
    const { open } = fakePopup();
    open.mockImplementation(() => null);
    const sent = serve();
    renderPage(<Harness pr={pending()} freshAuth={FA} />);
    await waitFor(() => expect(box()).not.toBeNull());
    await userEvent.type(phrase(), 'remove 2 mailboxes');
    fireEvent.click(go());
    await waitFor(() =>
      expect(box()).toHaveTextContent('Allow pop-ups for this page: the fresh sign-in opens in a small window.')
    );
    // The Hub offers no fresh sign-in: fail closed, no window.
    act(() => setProps({ pr: pending(), freshAuth: null }));
    fireEvent.click(go());
    await waitFor(() => expect(box()).toHaveTextContent("A fresh sign-in isn't available right now. Try again later."));
    expect(open).toHaveBeenCalledTimes(1);
    expect(writes(sent)).toEqual([]);
  });

  it('a different removal clears the typed phrase', async () => {
    serve();
    renderPage(<Harness pr={pending()} freshAuth={FA} />);
    await waitFor(() => expect(box()).not.toBeNull());
    await userEvent.type(phrase(), 'remove 2 mailboxes');
    expect(go()).not.toBeDisabled();
    act(() =>
      setProps({
        pr: pending({
          confirm_phrase: 'remove 3 mailboxes',
          accounts: [...pending().accounts, { username: 'c', uuid: 'u-3', revoked: true }],
        }),
        freshAuth: FA,
      })
    );
    await waitFor(() => expect(phrase()).toHaveValue(''));
    expect(go()).toBeDisabled();
    expect(go()).toHaveAttribute('data-mail-uuids', 'u-1,u-2,u-3');
  });

  it('confirmed shows no form', async () => {
    serve();
    const { container } = renderPage(<MassRemoval pr={pending({ confirmed: true })} freshAuth={FA} />);
    await waitFor(() => expect(box()).not.toBeNull());
    expect(box()).toHaveTextContent(REMOVAL_CONFIRMED);
    expect(REMOVAL_CONFIRMED).toBe('Confirmed: the removal goes with the next update.');
    expect(document.querySelector('[data-mail-removal]')).toBeNull();
    expect(go()).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('impersonating: Remove the mailboxes is read-only', async () => {
    const sent = serve({}, true);
    renderPage(<MassRemoval pr={pending()} freshAuth={FA} />);
    await waitFor(() => expect(box()).toHaveTextContent(READ_ONLY_REASON));
    await userEvent.type(phrase(), 'remove 2 mailboxes');
    expect(go()).toBeDisabled();
    expect(writes(sent)).toEqual([]);
  });
});

/** <MassRemoval> whose props a test changes in place (setProps), below the page's providers. */
let setProps: (p: MassRemovalProps) => void = () => undefined;
function Harness(initial: MassRemovalProps) {
  const [p, set] = React.useState(initial);
  React.useEffect(() => {
    setProps = set;
  }, []);
  return <MassRemoval {...p} />;
}

function q(c: HTMLElement, s: string): HTMLElement {
  return c.querySelector<HTMLElement>(s)!;
}
