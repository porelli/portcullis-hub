/** Plan 9e Task 3: /signin/ renders your Sign-in page, Plan 6's SSH card inside #myssh-root. */
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen } from '@testing-library/react';
import SignInPage from '../app/signin/page';
import { renderSelf, serveSelf } from './self-harness';
import { findEl } from './person-fixtures';

afterEach(() => {
  cleanup();
});

describe('/signin/', () => {
  it('your Sign-in page, not a placeholder', async () => {
    serveSelf('bob');
    const r = renderSelf(<SignInPage />);
    await findEl(r.container, '#signin-root [data-msi-method="password"]');
    await findEl(r.container, '#myssh-root [data-ssh-card="bob"]');
    expect(screen.queryByText(/Built in Plan/)).toBeNull();
  });
});
