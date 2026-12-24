// The browser's zone for this file: Auckland, far from the Hub's Rome, so
// the Hub-zone assertions can't pass by accident (as hub-time.test.ts).
process.env.TZ = 'Pacific/Auckland';

import { describe, it, expect, afterEach, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { ConfirmationView } from '@portcullis/api';
import { ConfirmPage } from './confirm-page';
import { AppProviders } from '../shell/providers';
import { AppShell } from '../shell/app-shell';
import { makeSession, mockApi, json, renderWithSession } from '../../test/session-fixture';

let search = '';
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search),
  usePathname: () => '/confirm/',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

const ID = '7Q2M-KDWX';
const LONG = 'x'.repeat(3000);

function view(over: Partial<ConfirmationView> = {}): ConfirmationView {
  return {
    id: ID,
    state: 'pending',
    tool: 'portcullis__instance_delete',
    target: 'Nextcloud · Family (nextcloud-family)',
    resource: 'https://hub.example.test/mcp',
    client: 'claude-desktop',
    consequences: [
      'A backup of nextcloud-family is taken first.',
      'The instance, its containers and its volumes are removed. Its hostnames stop answering.',
    ],
    arguments: `{"instance":"nextcloud-family","note":"<script>alert(1)</script>","name":"repo\\u202E1","long":"${LONG}"}`,
    typed: 'delete nextcloud-family',
    created: '2026-12-22T10:43:10Z',
    expires: '2026-12-22T10:53:10Z',
    fresh_auth: {
      authorize_url: 'https://auth.example.test/realms/portcullis/protocol/openid-connect/auth',
      client_id: 'portcullis-fresh-auth',
      redirect_uri: 'https://hub.example.test/',
      pc_method: 'totp',
      refusal: 'This needs a stronger sign-in.',
    },
    ...over,
  };
}

const ZONE = { time_zone: 'Europe/Rome' };

function confirmEl(): HTMLElement {
  const el = document.getElementById('confirm');
  if (!el) throw new Error('no #confirm yet');
  return el;
}

async function a11y(container: Element) {
  const results = await axe(container, { rules: { 'color-contrast': { enabled: false } } });
  expect(results.violations).toEqual([]);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  search = '';
});

describe('ConfirmPage', () => {
  it('renders the request with every id and data attribute', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-22T10:43:30Z') });
    search = `?id=${ID}`;
    const fetchMock = mockApi({
      'GET /api/session': () => json(makeSession(ZONE)),
      [`GET /api/me/confirmations/${ID}`]: () => json(view()),
    });
    const { container } = renderWithSession(<ConfirmPage />);
    const root = await waitFor(confirmEl);

    expect(root.tagName).toBe('DIV');
    expect(root.dataset.id).toBe(ID);
    expect(root.dataset.state).toBe('pending');
    expect(root.dataset.typed).toBe('delete nextcloud-family');
    expect(root.dataset.authorizeUrl).toBe('https://auth.example.test/realms/portcullis/protocol/openid-connect/auth');
    expect(root.dataset.clientId).toBe('portcullis-fresh-auth');
    expect(root.dataset.redirectUri).toBe('https://hub.example.test/');
    expect(root.dataset.pcMethod).toBe('totp');
    expect(root.dataset.refusal).toBe('This needs a stronger sign-in.');
    for (const a of ['data-id', 'data-state', 'data-typed', 'data-authorize-url', 'data-client-id', 'data-redirect-uri', 'data-pc-method', 'data-refusal']) {
      expect(root.hasAttribute(a)).toBe(true);
    }

    // The pill names this listener's host; the title and the lead.
    expect(screen.getByText('hub.example.test')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Confirm an AI action' })).toBeInTheDocument();
    expect(
      screen.getByText('An AI client asked to do this as you. Nothing happens unless you approve it here.')
    ).toBeInTheDocument();

    // The facts, times in the Hub zone (Rome, UTC+1) with seconds.
    const dl = root.querySelector('dl')!;
    expect(dl).toHaveTextContent('Actionportcullis__instance_delete');
    expect(dl.querySelector('code')).toHaveTextContent('portcullis__instance_delete');
    expect(dl).toHaveTextContent('TargetNextcloud · Family (nextcloud-family)');
    expect(dl).toHaveTextContent('Requested byclaude-desktop at 22 Dec 2026, 11:43:10');
    expect(dl).toHaveTextContent('Valid until22 Dec 2026, 11:53:10 (in 9 min)');
    expect(dl).toHaveTextContent('Resourcehttps://hub.example.test/mcp');

    expect(screen.getByRole('heading', { name: 'What happens' })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);

    // The arguments: one text node, pretty-printed, never parsed, never clipped.
    const args = document.getElementById('cf-args')!;
    expect(args.tagName).toBe('PRE');
    expect(args.childNodes).toHaveLength(1);
    expect(args.firstChild!.nodeType).toBe(Node.TEXT_NODE);
    expect(args.textContent).toContain('"note": "<script>alert(1)</script>"');
    expect(args.querySelector('script')).toBeNull();
    expect(document.querySelector('script')).toBeNull();
    expect(args.textContent).toContain('"name": "repo\\u202E1"');
    expect(args.textContent).not.toContain('\u202E');
    expect(args.textContent).toContain(`"long": "${LONG}"`);
    expect(args.textContent!.startsWith('{\n  "instance": "nextcloud-family",')).toBe(true);

    // The decide card (decide-card.test.tsx), with #cf-status inside it.
    const decide = document.getElementById('cf-decide')!;
    const status = document.getElementById('cf-status')!;
    expect(status).toHaveAttribute('role', 'status');
    expect(decide.contains(status)).toBe(true);
    expect(decide.contains(document.getElementById('cf-typed'))).toBe(true);
    expect(document.getElementById('cf-state-text')).toBeNull();

    // One read of the confirmation.
    const reads = fetchMock.mock.calls.filter(([r]) => new URL((r as Request).url).pathname.startsWith('/api/me/confirmations/'));
    expect(reads).toHaveLength(1);
    vi.useRealTimers();
    await a11y(container);
  });

  it('no consequences: no What happens', async () => {
    search = `?id=${ID}`;
    mockApi({
      'GET /api/session': () => json(makeSession(ZONE)),
      [`GET /api/me/confirmations/${ID}`]: () => json(view({ consequences: [], fresh_auth: null })),
    });
    renderWithSession(<ConfirmPage />);
    const root = await waitFor(confirmEl);
    expect(screen.queryByRole('heading', { name: 'What happens' })).toBeNull();
    // No fresh-auth client: the attributes are there, empty.
    expect(root.getAttribute('data-authorize-url')).toBe('');
    expect(root.getAttribute('data-refusal')).toBe('');
  });

  it('not found for 404, a bad id and the other listener', async () => {
    const sentence =
      "It doesn’t exist, it’s someone else’s, or it was made on the other address (people.example.test and hub.example.test each show only their own).";

    // A 404 (unknown, someone else's): the same page, no detail.
    search = `?id=${ID}`;
    mockApi({
      'GET /api/session': () => json(makeSession(ZONE)),
      [`GET /api/me/confirmations/${ID}`]: () => json({ error: 'confirmation not found' }, 404),
    });
    let r = renderWithSession(<ConfirmPage />);
    expect(await screen.findByRole('heading', { name: 'No such confirmation' })).toBeInTheDocument();
    expect(screen.getByText(sentence)).toBeInTheDocument();
    expect(screen.queryByText(/confirmation not found/)).toBeNull();
    expect(document.getElementById('confirm')).toBeNull();
    await a11y(r.container);
    r.unmount();

    // The other listener's (a hub confirmation opened on people.<domain>): a 404 too.
    mockApi({
      'GET /api/session': () => json(makeSession({ ...ZONE, listener: 'people' })),
      [`GET /api/me/confirmations/${ID}`]: () => json({ error: 'not found' }, 404),
    });
    r = renderWithSession(<ConfirmPage />);
    expect(await screen.findByRole('heading', { name: 'No such confirmation' })).toBeInTheDocument();
    expect(screen.getByText(sentence)).toBeInTheDocument();
    r.unmount();

    // A bad id, or none: the page without any request.
    for (const s of ['?id=../../api/session', '?id=ABC1', `?id=${'a'.repeat(65)}`, '']) {
      search = s;
      const fetchMock = mockApi({ 'GET /api/session': () => json(makeSession(ZONE)) });
      r = renderWithSession(<ConfirmPage />);
      expect(await screen.findByRole('heading', { name: 'No such confirmation' })).toBeInTheDocument();
      const paths = fetchMock.mock.calls.map(([req]) => new URL((req as Request).url).pathname);
      expect(paths).toEqual(['/api/session']);
      r.unmount();
    }
  });

  it('a decided confirmation shows its final state and no decide controls', async () => {
    const cases: [ConfirmationView['state'], string, Partial<ConfirmationView>][] = [
      [
        'approved',
        'Approved. Go back to your AI client and ask it to try again.This approval works once, for exactly these arguments, until 11:53.',
        {},
      ],
      ['declined', 'Declined. Nothing was done.', {}],
      [
        'expired',
        'This confirmation expired at 11:53. Nothing was done.Ask your AI client to try again: it gets a new link.',
        {},
      ],
      [
        'consumed',
        "This approval was already used.The AI client ran the action at 11:44. There’s nothing to do here.",
        { decided_at: '2026-12-22T10:44:02Z' },
      ],
    ];
    search = `?id=${ID}`;
    for (const [state, words, over] of cases) {
      mockApi({
        'GET /api/session': () => json(makeSession(ZONE)),
        [`GET /api/me/confirmations/${ID}`]: () => json(view({ state, ...over })),
      });
      const r = renderWithSession(<ConfirmPage />);
      const root = await waitFor(confirmEl);
      expect(root.dataset.state).toBe(state);
      const text = document.getElementById('cf-state-text')!;
      expect(text.tagName).toBe('P');
      expect(text).toHaveTextContent(words);
      const decide = document.getElementById('cf-decide')!;
      expect(decide.contains(text)).toBe(true);
      expect(decide.contains(document.getElementById('cf-status'))).toBe(true);
      expect(document.getElementById('cf-typed')).toBeNull();
      expect(document.getElementById('cf-approve')).toBeNull();
      expect(document.getElementById('cf-decline')).toBeNull();
      // The request stays shown above.
      expect(document.getElementById('cf-args')).not.toBeNull();
      await a11y(r.container);
      r.unmount();
    }
  });

  it('one #cf-typed per page', async () => {
    // The whole frame on /confirm/: the providers (with the in-Hub
    // TypedConfirmProvider) and the focused shell. No TypedConfirmDialog mounts.
    search = `?id=${ID}`;
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }))
    );
    mockApi({
      'GET /api/session': () => json(makeSession(ZONE)),
      [`GET /api/me/confirmations/${ID}`]: () => json(view()),
    });
    const { baseElement } = renderWithSession(
      <AppProviders>
        <AppShell nav={[]}>
          <ConfirmPage />
        </AppShell>
      </AppProviders>
    );
    await waitFor(confirmEl);
    await waitFor(() => expect(document.getElementById('cf-typed')).not.toBeNull());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(baseElement.querySelector('[role="dialog"]')).toBeNull();
    for (const id of ['confirm', 'cf-args', 'cf-decide', 'cf-typed', 'cf-approve', 'cf-decline', 'cf-status']) {
      expect(document.querySelectorAll(`#${id}`)).toHaveLength(1);
    }
  });
});
