import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OpProgressProvider, useOpProgress } from './op-progress-context';
import { OP_ID, running } from './test-fixtures';
import { json, makeSession, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Opener({ opId }: { opId?: string }) {
  const { open } = useOpProgress();
  return (
    <button type="button" onClick={() => open('firefly-iii', opId)}>
      show progress
    </button>
  );
}

describe('<OpProgressProvider>', () => {
  it('open(instance, opId) shows that op in the sheet; Close hides it', async () => {
    const asked: (string | null)[] = [];
    mockApi({
      'GET /api/session': () => json(makeSession()),
      'GET /api/instances/firefly-iii/op': (req) => {
        asked.push(new URL(req.url).searchParams.get('op_id'));
        return json(running());
      },
    });
    renderWithSession(
      <OpProgressProvider>
        <Opener opId={OP_ID} />
      </OpProgressProvider>
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'show progress' }));
    expect(await screen.findByRole('dialog', { name: 'Updating firefly-iii' })).toBeTruthy();
    expect(asked).toEqual([OP_ID]);
    await userEvent.click(document.querySelector<HTMLButtonElement>('[data-opp-close]')!);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('open(instance) without an op id shows its last operation', async () => {
    const asked: (string | null)[] = [];
    mockApi({
      'GET /api/session': () => json(makeSession()),
      'GET /api/instances/firefly-iii/op': (req) => {
        asked.push(new URL(req.url).searchParams.get('op_id'));
        return json(running());
      },
    });
    renderWithSession(
      <OpProgressProvider>
        <Opener />
      </OpProgressProvider>
    );
    await userEvent.click(await screen.findByRole('button', { name: 'show progress' }));
    expect(await screen.findByRole('dialog', { name: 'Updating firefly-iii' })).toBeTruthy();
    // First the last op (no op_id), then that op by its id.
    expect(asked[0]).toBeNull();
    await vi.waitFor(() => expect(asked).toContain(OP_ID));
  });

  it('useOpProgress outside the provider throws', () => {
    const Bare = () => {
      useOpProgress();
      return null;
    };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Bare />)).toThrow('useOpProgress needs an <OpProgressProvider>');
  });
});
