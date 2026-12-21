import { describe, it, expect, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { Button } from '../button';
import { READ_ONLY_REASON } from './session-context';
import { makeSession, mockApi, json, renderWithSession, IMPERSONATING } from '../../test/session-fixture';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('<Button write>', () => {
  it('the reason text is exactly "Read-only while impersonating"', () => {
    expect(READ_ONLY_REASON).toBe('Read-only while impersonating');
  });

  it('with an impersonation session: disabled, reason as title and as accessible description', async () => {
    mockApi({ 'GET /api/session': () => json(makeSession({ impersonation: IMPERSONATING })) });
    const onClick = vi.fn();
    const { baseElement } = renderWithSession(
      <main>
        <Button write onClick={onClick}>
          Save
        </Button>
      </main>
    );
    const button = await screen.findByRole('button', { name: 'Save' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('title', 'Read-only while impersonating');
    expect(button).toHaveAccessibleDescription('Read-only while impersonating');
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
    const results = await axe(baseElement, { rules: { 'color-contrast': { enabled: false } } });
    expect(results.violations).toEqual([]);
  });

  it('without impersonation: enabled, no reason', async () => {
    mockApi({ 'GET /api/session': () => json(makeSession()) });
    const onClick = vi.fn();
    renderWithSession(
      <Button write onClick={onClick}>
        Save
      </Button>
    );
    const button = await screen.findByRole('button', { name: 'Save' });
    expect(button).toBeEnabled();
    expect(button).not.toHaveAttribute('title');
    expect(button).not.toHaveAttribute('aria-describedby');
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('a plain Button (no write) stays enabled while impersonating', async () => {
    mockApi({ 'GET /api/session': () => json(makeSession({ impersonation: IMPERSONATING })) });
    renderWithSession(<Button>Stop</Button>);
    expect(await screen.findByRole('button', { name: 'Stop' })).toBeEnabled();
  });

  it('keeps an explicit disabled and a caller description', () => {
    render(
      <>
        <p id="hint">Needs a name</p>
        <Button write disabled aria-describedby="hint">
          Save
        </Button>
      </>
    );
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription('Needs a name');
  });
});
