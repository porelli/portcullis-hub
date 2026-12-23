import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, cleanup, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { AdminHint } from './admin-hint';
import { AXE_RULES, renderApps, serveApps } from '../../test/test-render';
import { makeSession } from '../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('<AdminHint>', () => {
  it('admin hint only for the bootstrap admin', async () => {
    serveApps({}, makeSession({ bootstrap_admin: true }));
    const { container } = renderApps(<AdminHint />);
    const hint = await waitFor(() => {
      const el = document.querySelector('#admin-hint');
      if (!el) throw new Error('no #admin-hint');
      return el;
    });
    expect(hint).toHaveAttribute('role', 'note');
    expect(hint).toHaveTextContent(
      'You’re signed in as the built-in admin, which can’t use apps. Invite yourself as a person to use them.'
    );
    expect(screen.getByRole('link', { name: 'Invite yourself as a person to use them.' })).toHaveAttribute(
      'href',
      'https://people.example.test/#invite'
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    serveApps({}, makeSession({ bootstrap_admin: false }));
    renderApps(
      <>
        <p>page</p>
        <AdminHint />
      </>
    );
    await screen.findByText('page');
    expect(document.querySelector('#admin-hint')).toBeNull();
  });
});
