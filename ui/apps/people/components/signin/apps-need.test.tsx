import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, render } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { AppsNeed, needWords } from './apps-need';
import { signinView } from '../../test/signin-fixtures';

afterEach(() => cleanup());

describe('<AppsNeed>', () => {
  it('words per state in both modes', async () => {
    expect([true, false, null].map((ok) => needWords(ok))).toEqual([
      'you can sign in',
      'none of your methods meets it',
      'not known yet',
    ]);
    expect([true, false, undefined].map((ok) => needWords(ok, 'bob'))).toEqual([
      'bob can sign in',
      'none of bob’s methods meets it',
      'not known yet',
    ]);
    const { container } = render(<AppsNeed apps={signinView().apps} user="bob" />);
    expect([...container.querySelectorAll('li')].map((l) => l.textContent)).toEqual([
      'JellyfinStandardbob can sign in',
      'VaultStrongnone of bob’s methods meets it',
      'WikiCustomnot known yet',
    ]);
    expect((await axe(container)).violations).toEqual([]);
    cleanup();
    expect(render(<AppsNeed apps={[]} />).container).toHaveTextContent('No apps yet.');
  });
});
