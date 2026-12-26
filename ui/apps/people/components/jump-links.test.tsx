import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { JumpLinks } from './jump-links';
import { jumpItems } from './person/person-page';

afterEach(() => cleanup());

describe('<JumpLinks>', () => {
  it('links to shown sections only', async () => {
    const base = {
      details: true as const,
      edit: false,
      markVerified: false,
      groups: true as const,
      addToGroup: false,
      apps: false,
      signin: null,
      mail: false,
      access: false,
      history: false,
      delete: false,
      invite: false,
    };
    expect(jumpItems(base).map((i) => i.label)).toEqual(['Details', 'Groups']);
    expect(jumpItems({ ...base, signin: 'card', mail: true, access: true }).map((i) => i.id)).toEqual([
      'pp-details',
      'pp-groups',
      'pp-signin',
      'pp-mail',
      'pp-access',
    ]);
    const { container } = render(<JumpLinks items={jumpItems({ ...base, apps: true, history: true })} />);
    const nav = screen.getByRole('navigation', { name: 'On this page' });
    expect(nav).toHaveClass('jump9');
    expect(nav).toHaveClass('overflow-x-auto');
    expect([...nav.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Details', '#pp-details'],
      ['Groups and apps', '#pp-groups'],
      ['History', '#pp-history'],
    ]);
    expect((await axe(container)).violations).toEqual([]);
    cleanup();
    const empty = render(<JumpLinks items={[]} />);
    expect(empty.container.innerHTML).toBe('');
  });
});
