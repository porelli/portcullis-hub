import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, render } from '@testing-library/react';
import { SignInStatus } from './signin-status';

afterEach(() => cleanup());

describe('<SignInStatus>', () => {
  it('card and panel status lines', () => {
    const { container } = render(
      <>
        <SignInStatus text="Revoked 4F2A9C01." />
        <SignInStatus panel warn text="<b>refused</b>" />
      </>
    );
    const card = container.querySelector('[data-msi-status]')!;
    expect(card).toHaveAttribute('role', 'status');
    expect(card).toHaveTextContent('Revoked 4F2A9C01.');
    expect(card).toHaveClass('text-text-muted');
    const panel = container.querySelector('[data-msi-pstatus]')!;
    expect(panel).toHaveAttribute('role', 'status');
    expect(panel).toHaveClass('text-warn-text');
    expect(panel.textContent).toBe('<b>refused</b>');
    expect(container.querySelector('b')).toBeNull();
  });
});
