import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { json, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { SignInHistory } from './signin-history';
import { SESSIONS, findEl } from '../../test/person-fixtures';

const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const e = (kind: string, over: Record<string, unknown> = {}) => ({
  time: '2026-12-22T09:00:00Z',
  kind,
  methods: [],
  score: null,
  app: '',
  ip: '',
  browser: '',
  by: '',
  reason: '',
  detail: '',
  ...over,
});

describe('<SignInHistory>', () => {
  it('older, refresh, unknown note', async () => {
    const queries: string[] = [];
    let first = () =>
      json({ entries: [e('sign_in', { methods: ['security_key'] }), e('failed')], next: 'CUR/1', unknown: ['opened'] });
    mockApi({
      'GET /api/session': () => json(SESSIONS.alice),
      'GET /api/directory/users/bob/signin/history': (r) => {
        const q = new URL(r.url).search;
        queries.push(q);
        if (q.includes('before='))
          return json({ entries: [e('impersonation', { by: 'alice' })], next: '', unknown: ['audit'] });
        return first();
      },
    });
    const user = userEvent.setup();
    const { container } = renderWithSession(<SignInHistory url="/api/directory/users/bob/signin/history" />);
    const ol = await findEl(container, '[data-msi-hist]');
    expect(queries[0]).toBe('?limit=20');
    expect([...ol.querySelectorAll('li')].map((l) => l.getAttribute('data-hist-kind'))).toEqual(['ok', 'failed']);
    expect(screen.getByRole('note')).toHaveTextContent('(apps opened)');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Show older: the cursor as it came; the notes add up.
    await user.click(container.querySelector<HTMLElement>('[data-msi-act="hist-more"]')!);
    await waitFor(() => expect(container.querySelectorAll('[data-msi-hist] li')).toHaveLength(3));
    expect(queries[1]).toBe('?limit=20&before=CUR%2F1');
    expect(container.querySelector('[data-hist-kind="imp"]')).toHaveTextContent('alice signed in as you');
    expect(screen.getByRole('note')).toHaveTextContent('(apps opened, certificate and help entries)');
    expect(container.querySelector('[data-msi-act="hist-more"]')).toBeNull();

    // Refresh: from the start.
    first = () => json({ entries: [], next: '', unknown: [] });
    await user.click(container.querySelector<HTMLElement>('[data-msi-act="hist-reload"]')!);
    await screen.findByText('Nothing yet.');
    expect(screen.queryByRole('note')).toBeNull();
  });
});
