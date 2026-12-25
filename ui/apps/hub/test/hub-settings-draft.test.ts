/**
 * Plan 7.0 Task 5: a Settings card's draft (useCardDraft) and its footer
 * words (changesWords).
 */
import * as React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { ConfirmProvider } from '@portcullis/ui';
import { LeaveGuardProvider, useLeaveAsk } from '../components/instance/leave-guard';
import { changesWords, useCardDraft, type CardDraft } from '../lib/hub-settings/draft';

afterEach(cleanup);

type Limits = { lifetime: number; idle: number; groups: string[] };
const SERVER: Limits = { lifetime: 12, idle: 30, groups: ['admins'] };
const OPTS = { guardKey: 'settings:limits', guardName: 'Sign-in limits' };

describe('changesWords', () => {
  it('changes words', () => {
    expect(changesWords(0)).toBe('No changes');
    expect(changesWords(1)).toBe('1 change');
    expect(changesWords(2)).toBe('2 changes');
    expect(changesWords(12)).toBe('12 changes');
  });
});

describe('useCardDraft', () => {
  it('discard restores', () => {
    const { result } = renderHook(() => useCardDraft(SERVER, OPTS));
    expect(result.current.draft).toEqual(SERVER);
    expect(result.current.changes).toBe(0);
    act(() => result.current.set({ lifetime: 8 }));
    act(() => result.current.set({ groups: ['admins', 'family'] }));
    expect(result.current.draft).toEqual({ lifetime: 8, idle: 30, groups: ['admins', 'family'] });
    expect(result.current.changes).toBe(2);
    // Back to the saved value: that key no longer counts (deep-equal).
    act(() => result.current.set({ groups: ['admins'] }));
    expect(result.current.changes).toBe(1);
    act(() => result.current.discard());
    expect(result.current.draft).toEqual(SERVER);
    expect(result.current.changes).toBe(0);
    expect(result.current.stale).toBe(false);
  });

  it('a custom count', () => {
    const count = (a: Limits, b: Limits) => Math.abs(a.groups.length - b.groups.length);
    const { result } = renderHook(() => useCardDraft(SERVER, { ...OPTS, count }));
    act(() => result.current.set({ lifetime: 1, groups: ['a', 'b', 'c'] }));
    expect(result.current.changes).toBe(2);
  });

  it('a clean card adopts the refetch; a dirty one goes stale', () => {
    const { result, rerender } = renderHook(({ server }) => useCardDraft(server, OPTS), {
      initialProps: { server: undefined as Limits | undefined },
    });
    expect(result.current.changes).toBe(0);
    expect(result.current.stale).toBe(false);
    rerender({ server: SERVER });
    expect(result.current.draft).toEqual(SERVER);

    // Clean: each refetch is adopted.
    const next = { ...SERVER, idle: 45 };
    rerender({ server: next });
    expect(result.current.draft).toEqual(next);
    expect(result.current.stale).toBe(false);

    // Dirty: the draft stays; a refetch with the same values isn't stale.
    act(() => result.current.set({ lifetime: 6 }));
    rerender({ server: { ...next } });
    expect(result.current.stale).toBe(false);
    // The key the admin changed also changed elsewhere: stale.
    rerender({ server: { ...next, lifetime: 24 } });
    expect(result.current.draft).toEqual({ ...next, lifetime: 6 });
    expect(result.current.changes).toBe(1);
    expect(result.current.stale).toBe(true);

    // Discard loads the new values.
    act(() => result.current.discard());
    expect(result.current.draft).toEqual({ ...next, lifetime: 24 });
    expect(result.current.stale).toBe(false);
    expect(result.current.changes).toBe(0);
  });

  it('an inline server object (a new identity each render) settles, clean and dirty', () => {
    // useCardDraft(data && {text: data.text}, …): equal values are the same server value.
    let renders = 0;
    const { result, rerender } = renderHook(
      ({ idle }) => {
        renders++;
        return useCardDraft({ lifetime: 12, idle, groups: ['admins'] }, OPTS);
      },
      { initialProps: { idle: 30 } }
    );
    expect(result.current.draft).toEqual(SERVER);
    expect(result.current.changes).toBe(0);
    rerender({ idle: 30 });
    expect(result.current.changes).toBe(0);

    // Dirty: re-renders with an equal inline value keep the draft, not stale.
    act(() => result.current.set({ lifetime: 6 }));
    rerender({ idle: 30 });
    rerender({ idle: 30 });
    expect(result.current.draft).toEqual({ ...SERVER, lifetime: 6 });
    expect(result.current.changes).toBe(1);
    expect(result.current.stale).toBe(false);

    // A real change still rebases: the untouched key follows.
    rerender({ idle: 45 });
    expect(result.current.draft).toEqual({ ...SERVER, lifetime: 6, idle: 45 });
    expect(result.current.changes).toBe(1);
    act(() => result.current.discard());
    expect(result.current.draft).toEqual({ ...SERVER, idle: 45 });
    expect(result.current.changes).toBe(0);
    rerender({ idle: 45 });
    expect(result.current.changes).toBe(0);
    // A handful of renders, never a re-render loop.
    expect(renders).toBeLessThan(30);
  });

  it('an untouched key changed elsewhere is adopted silently', () => {
    const { result, rerender } = renderHook(({ server }) => useCardDraft(server, OPTS), {
      initialProps: { server: SERVER },
    });
    act(() => result.current.set({ lifetime: 6 }));
    rerender({ server: { ...SERVER, idle: 60, groups: ['admins', 'ops'] } });
    // The admin's lifetime stays; idle and groups follow the server.
    expect(result.current.draft).toEqual({ lifetime: 6, idle: 60, groups: ['admins', 'ops'] });
    expect(result.current.changes).toBe(1);
    expect(result.current.stale).toBe(false);
    // Discard: the newest server values.
    act(() => result.current.discard());
    expect(result.current.draft).toEqual({ lifetime: 12, idle: 60, groups: ['admins', 'ops'] });
  });

  it('discard after a save loads the saved values', () => {
    const { result } = renderHook(({ server }) => useCardDraft(server, OPTS), {
      initialProps: { server: SERVER },
    });
    act(() => result.current.set({ lifetime: 6 }));
    act(() => result.current.saved({ ...SERVER, lifetime: 6 }));
    // Before the refetch: another edit, then Discard.
    act(() => result.current.set({ idle: 1 }));
    expect(result.current.changes).toBe(1);
    act(() => result.current.discard());
    expect(result.current.draft).toEqual({ ...SERVER, lifetime: 6 });
    expect(result.current.changes).toBe(0);
  });

  it('saved keeps the saved values until the refetch', () => {
    const { result, rerender } = renderHook(({ server }) => useCardDraft(server, OPTS), {
      initialProps: { server: SERVER },
    });
    act(() => result.current.set({ lifetime: 6 }));
    act(() => result.current.saved({ ...SERVER, lifetime: 6 }));
    expect(result.current.draft.lifetime).toBe(6);
    expect(result.current.changes).toBe(0);
    expect(result.current.stale).toBe(false);
    rerender({ server: { ...SERVER, lifetime: 6 } });
    expect(result.current.draft.lifetime).toBe(6);
    expect(result.current.changes).toBe(0);
  });

  it('the guard registers only while dirty', async () => {
    const wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(ConfirmProvider, null, React.createElement(LeaveGuardProvider, null, children));
    const { result } = renderHook(() => ({ card: useCardDraft(SERVER, OPTS), ask: useLeaveAsk() }), { wrapper });

    // Clean: leaving is fine without a question.
    let ok: boolean | undefined;
    await act(async () => {
      ok = await result.current.ask();
    });
    expect(ok).toBe(true);
    expect(screen.queryByRole('alertdialog')).toBeNull();

    // Dirty: "Leave Sign-in limits?" with Stay.
    act(() => result.current.card.set({ idle: 5 }));
    let asked!: Promise<boolean>;
    act(() => {
      asked = result.current.ask();
    });
    expect(await screen.findByText('Leave Sign-in limits?')).toBeTruthy();
    await act(async () => {
      screen.getByRole('button', { name: 'Stay' }).click();
    });
    expect(await asked).toBe(false);

    // Clean again (Discard): no question.
    act(() => result.current.card.discard());
    await act(async () => {
      ok = await result.current.ask();
    });
    expect(ok).toBe(true);
  });

  it('the guard unregisters after a save and on unmount', async () => {
    let card!: CardDraft<Limits>;
    let ask!: () => Promise<boolean>;
    function Card() {
      card = useCardDraft(SERVER, OPTS);
      return null;
    }
    function Probe() {
      ask = useLeaveAsk();
      return null;
    }
    const page = (shown: boolean) =>
      React.createElement(
        ConfirmProvider,
        null,
        React.createElement(LeaveGuardProvider, null, shown ? React.createElement(Card) : null, React.createElement(Probe))
      );
    const { rerender } = render(page(true));
    const leaveFine = async () => {
      let ok: boolean | undefined;
      await act(async () => {
        ok = await ask();
      });
      return ok;
    };

    // saved(): clean, so no question.
    act(() => card.set({ idle: 5 }));
    act(() => card.saved({ ...SERVER, idle: 5 }));
    expect(card.changes).toBe(0);
    expect(await leaveFine()).toBe(true);
    expect(screen.queryByRole('alertdialog')).toBeNull();

    // Dirty, then the card goes away: its source goes with it.
    act(() => card.set({ idle: 9 }));
    expect(card.changes).toBe(1);
    rerender(page(false));
    expect(await leaveFine()).toBe(true);
    expect(screen.queryByText('Leave Sign-in limits?')).toBeNull();
  });
});
