import * as React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { AccessTable } from './access-table';
import { ACCESS_LAB, AXE } from '../../test/ssh-delegated-fixtures';

afterEach(() => cleanup());

describe('<AccessTable>', () => {
  it('rows as text with words', async () => {
    const rows = [...ACCESS_LAB, { ...ACCESS_LAB[0]!, person: 'a<b', host: '', via: ['x', 'y'] }];
    const { container } = render(<AccessTable rows={rows} title="Who can reach lab" />);
    expect(screen.getByRole('heading', { name: 'Who can reach lab' })).toBeInTheDocument();
    for (const h of ['Person', 'Account', 'Host', 'sudo', 'Via', 'Status'])
      expect(screen.getByRole('columnheader', { name: h })).toBeInTheDocument();
    // A hostile name is literal text, linked to the person.
    expect(screen.getByRole('link', { name: 'a<b' })).toHaveAttribute('href', '/people/?name=a%3Cb');
    // No host: "—"; sudo: "yes"; via joined.
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.getByText('yes')).toBeInTheDocument();
    expect(screen.getByText('x, y')).toBeInTheDocument();
    // The status word: ok, or the row's own word in amber.
    expect(screen.getAllByText('ok').length).toBeGreaterThan(0);
    expect(screen.getByText('no sign-in method').className).toMatch(/warn-text/);
    expect((await axe(container, AXE)).violations).toEqual([]);
  });

  it('Nobody. when empty', () => {
    render(<AccessTable rows={[]} title="Who can reach media" />);
    expect(screen.getByText('Nobody.')).toBeInTheDocument();
  });
});
