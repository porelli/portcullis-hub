import { describe, it, expect, afterEach, vi } from 'vitest';
import { screen, cleanup } from '@testing-library/react';
import StopPage from '../app/impersonation/stop/page';
import { makeSession, mockApi, json, renderWithSession, IMPERSONATING } from '../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('people /impersonation/stop (the Hub banner links here)', () => {
  it('renders the Stop page for the running impersonation', async () => {
    mockApi({ 'GET /api/session': () => json(makeSession({ listener: 'people', impersonation: IMPERSONATING })) });
    renderWithSession(<StopPage />);
    const heading = await screen.findByRole('heading', { name: 'Stop signing in as bob' });
    expect(heading.closest('#imp-stop')).toBeTruthy();
  });
});
