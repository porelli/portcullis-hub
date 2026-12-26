/**
 * The verified_email option on the instance Settings tab (the old
 * settings.js verifiedEmailHtml; TestVerifiedEmailPanelJS, moved here from
 * the people page by Plan 9b).
 */
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, render } from '@testing-library/react';
import type { OptionView } from '@portcullis/api';
import type { Draft } from '../../lib/settings/draft';
import { VerifiedEmail } from './option-block';

afterEach(() => cleanup());

const o = { key: 'email', label: 'Account email', type: 'verified_email' } as unknown as OptionView;
const at = (population: unknown) =>
  render(<VerifiedEmail o={o} draft={{ panel: { population } } as unknown as Draft} />).container;

describe('<VerifiedEmail>', () => {
  it('who has no verified email: the count, Show, names as text; never an editor', () => {
    let c = at({ count: 3, no_verified_email: ['bob', '<carol>'] });
    expect(c).toHaveTextContent("2 members have no verified email and can't have an account.");
    expect(c.querySelector('summary')).toHaveTextContent('Show');
    expect([...c.querySelectorAll('li')].map((l) => l.textContent)).toEqual(['bob', '<carol>']);
    expect(c.querySelector('carol')).toBeNull();
    expect(c).toHaveTextContent('set by the Hub');
    expect(c.querySelector('input')).toBeNull();
    cleanup();
    c = at({ count: 3, no_verified_email: ['bob'] });
    expect(c).toHaveTextContent("1 member has no verified email and can't have an account.");
    cleanup();
    c = at({ count: 3 });
    expect(c).toHaveTextContent('Everyone with access has a verified email.');
    expect(c).not.toHaveTextContent('Show');
  });
});
