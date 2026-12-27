import { describe, it, expect, vi, afterEach, beforeAll, afterAll } from 'vitest';
import * as React from 'react';
import { cleanup, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { json, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { PersonPage } from './person-page';
import { CORE, NONE, SESSIONS, directory, findEl } from '../../test/person-fixtures';

vi.mock('next/navigation', () => ({
  usePathname: () => '/people/',
  useSearchParams: () => new URLSearchParams(''),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };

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

describe('<CoreAdminNote>', () => {
  it('the built-in administrator: note, tags, Add to group locked', async () => {
    mockApi({
      'GET /api/session': () => json(SESSIONS.alice),
      'GET /api/directory': () => json(directory('alice', [CORE(NONE)])),
    });
    const r = renderWithSession(<PersonPage name="admin" action={null} />);
    const note = await findEl(r.container, '.pd-core-admin');
    expect(note).toHaveAttribute('role', 'note');
    expect(note).toHaveTextContent(
      'This is the built-in administrator. It manages Portcullis (apps, people, settings) but can’t be added to groups, so it can’t use your apps. To use apps, invite yourself as a regular person and add that account to the apps’ groups.'
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'adminbootstrap admin (server-managed)administrator'
    );
    const add = screen.getByRole('button', { name: /Add to group/ });
    expect(add).toBeDisabled();
    expect(add).toHaveAttribute('aria-describedby', 'pd-core-admin-why');
    expect(r.container.querySelector('#pd-core-admin-why')).toHaveTextContent(
      'The built-in administrator can’t be added to groups.'
    );
    expect(r.container.querySelector('li[data-group="lldap_admin"]')).toHaveTextContent('protected account');
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);
  });
});
