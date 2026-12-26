/**
 * Plan 9f Task 6: My apps' read-only note while impersonating (the
 * mockup's imp_note): the admin and the target as text, the confirm page
 * a link only while a confirmation is waiting, and no note otherwise.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { ImpersonationNote } from './imp-note';
import { AXE_RULES, aiView, aline, json, renderPeople, serve } from './test-fixtures';

afterEach(() => {
  cleanup();
});

describe('<ImpersonationNote>', () => {
  it('the note with the admin and the target, as text', async () => {
    serve({ 'GET /api/me/ai': () => json(aiView()) }, { imp: true });
    const { container } = renderPeople(<ImpersonationNote ai />);
    const note = await screen.findByRole('note');
    expect(note.textContent).toBe(
      'Read-only while you are signed in as someone else: Disconnect, Save, Clear and the file-share passwords are off, and on the confirm page Approve and Decline are disabled (alice can’t approve AI actions as bob).'
    );
    expect(note.querySelector('svg')).toBeTruthy();
    // Nothing waiting: "confirm page" is text.
    await new Promise((r) => setTimeout(r, 20));
    expect(note.querySelector('a')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('links the confirm page while a confirmation is waiting', async () => {
    serve(
      {
        'GET /api/me/ai': () =>
          json(
            aiView({
              activity: [
                aline({
                  decision: 'confirm:7Q2M-KDWX',
                  decision_kind: 'confirm',
                  confirmation_id: '7Q2M-KDWX',
                }),
              ],
            })
          ),
      },
      { imp: true }
    );
    renderPeople(<ImpersonationNote ai />);
    const note = await screen.findByRole('note');
    const link = await waitFor(() => {
      const a = note.querySelector('a');
      if (!a) throw new Error('no link yet');
      return a;
    });
    expect(link.textContent).toBe('confirm page');
    expect(link.getAttribute('href')).toBe('/confirm/');
  });

  it('no note when not impersonating', async () => {
    const s = serve({ 'GET /api/me/ai': () => json(aiView()) });
    const { container } = renderPeople(
      <div>
        <ImpersonationNote ai />
        <p>drawn</p>
      </div>
    );
    await screen.findByText('drawn');
    expect(container.querySelector('[role="note"]')).toBeNull();
    expect(s.sent.filter((r) => r.path === '/api/me/ai')).toEqual([]);
  });
});
