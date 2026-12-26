/** Plan 9b Task 8: a person's History, only with can.history (the person page shows it by `sections`). */
import { describe, it, expect, vi, afterEach, beforeAll, afterAll } from 'vitest';
import * as React from 'react';
import { cleanup, screen } from '@testing-library/react';
import { json, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { PersonPage } from './person-page';
import { ALL, BOB, NONE, SESSIONS, directory, findEl } from '../../test/person-fixtures';

vi.mock('next/navigation', () => ({
  usePathname: () => '/people/',
  useSearchParams: () => new URLSearchParams(''),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

beforeAll(() => {
  process.env.__NEXT_TRAILING_SLASH = '1';
});
afterAll(() => {
  delete process.env.__NEXT_TRAILING_SLASH;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('<HistoryCard>', () => {
  it('shown only with can.history', async () => {
    const reads: string[] = [];
    const serve = (can: typeof ALL) =>
      mockApi({
        'GET /api/session': () => json(SESSIONS.alice),
        'GET /api/directory': () => json(directory('alice', [BOB(can)])),
        'GET /api/directory/audit': (r) => {
          reads.push(new URL(r.url).search);
          return json([
            {
              time: '2026-12-20T10:00:00Z',
              actor: 'alice',
              action: 'user.update',
              target: 'bob',
              result: 'ok',
              detail: '',
              kind: 'user.update',
              fields: {},
            },
          ]);
        },
      });
    serve({ ...NONE, history: true });
    let r = renderWithSession(<PersonPage name="bob" action={null} />);
    const card = await findEl(r.container, '#pp-history');
    expect(screen.getByRole('heading', { level: 2, name: 'History' }).id).toBe('pd-pp-hist-h');
    expect(card).toHaveTextContent('Changes to bob’s account and memberships, newest first (the audit log).');
    expect(
      screen.getByRole('navigation', { name: 'On this page' }).querySelector('a[href="#pp-history"]')
    ).not.toBeNull();
    expect(reads[0]).toBe('?user=bob');
    cleanup();

    reads.length = 0;
    serve({ ...ALL, history: false });
    r = renderWithSession(<PersonPage name="bob" action={null} />);
    await screen.findByRole('heading', { level: 1, name: /Bob Rossi/ });
    expect(r.container.querySelector('#pp-history')).toBeNull();
    expect(reads).toEqual([]);
  });
});
