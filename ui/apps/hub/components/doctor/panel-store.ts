'use client';

/**
 * useDoctorPanels(): the Doctor page's open fix and mute panels, by fp
 * (the old doctor.js fixes[fp]). One panel is open per card. The store
 * lives on the page, not in the cards: a refetch that redraws, moves (a
 * severity change) or drops a card never resets its panel, because the
 * card reads it again by fp (Review Focus 1, the old H11 M7 rule).
 *
 * - open() and close() leave a busy panel alone (a running fix is never
 *   closed or replaced, as the old openFix/Cancel refused it);
 * - update() names the fix it is for: a reply for a fix no longer open (an
 *   overtaken preview) changes nothing;
 * - keptFindings(): a fix that is applying or has an op (running, or ended
 *   and not closed yet) whose finding left the report keeps rendering its
 *   last finding; prune() drops every other panel whose finding left.
 */
import * as React from 'react';
import type { DoctorFinding, FixPlan } from '@portcullis/api';
import type { DoctorPanel } from './finding-card';

/** An error the panel shows: a preview's, an apply's, or a failed op's. */
export interface PanelError {
  message: string;
  status?: number;
  during: 'preview' | 'apply';
}

export interface FixPanelState {
  kind: 'fix';
  fix: string;
  /** The params as typed, by name. */
  params: Record<string, string>;
  /** The loaded preview (Apply needs its plan_hash); an edit, a 409 or a failed apply drops it. */
  plan?: FixPlan;
  /** A preview is in flight; seq numbers them (an overtaken reply is dropped). */
  loading?: boolean;
  seq: number;
  /** Apply was clicked and its op hasn't ended. */
  busy: boolean;
  /** Where the apply's op is polled (the 202's poll and op_id). */
  op?: { poll: string; opId: string };
  /** When Apply was clicked (Date.now()): the op's start when its record has no step times. */
  startedAt?: number;
  error?: PanelError;
  /** The finding as last shown: a kept card renders it once the report drops it. */
  finding: DoctorFinding;
}

export interface MutePanelState {
  kind: 'mute';
}

export type PanelState = FixPanelState | MutePanelState;

type Patch = Partial<Omit<FixPanelState, 'kind' | 'fix'>>;

export interface DoctorPanels {
  /** Every open panel, by fp (a new map after each change). */
  all: ReadonlyMap<string, PanelState>;
  get(fp: string): PanelState | undefined;
  /** Opens p on its card (f: the finding as shown); never over a busy panel. */
  open(p: DoctorPanel, f: DoctorFinding): void;
  /** Closes fp's panel; never a busy one. */
  close(fp: string): void;
  /** Drops the panels whose finding left the report (fps: the report's), but a kept fix's. */
  prune(fps: ReadonlySet<string>): void;
  /** Patches fp's panel when it is still that fix's. */
  update(fp: string, fix: string, patch: Patch | ((s: FixPanelState) => Patch)): void;
}

const isBusy = (s: PanelState | undefined) => s?.kind === 'fix' && s.busy;

class PanelStore {
  private snapshot: ReadonlyMap<string, PanelState> = new Map();
  private listeners = new Set<() => void>();

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };

  getSnapshot = () => this.snapshot;

  get = (fp: string) => this.snapshot.get(fp);

  private commit(change: (m: Map<string, PanelState>) => void) {
    const next = new Map(this.snapshot);
    change(next);
    this.snapshot = next;
    for (const l of this.listeners) l();
  }

  open = (p: DoctorPanel, f: DoctorFinding) => {
    if (isBusy(this.get(p.fp))) return;
    const s: PanelState =
      p.kind === 'mute' ? { kind: 'mute' } : { kind: 'fix', fix: p.fix, params: {}, seq: 0, busy: false, finding: f };
    this.commit((m) => m.set(p.fp, s));
  };

  close = (fp: string) => {
    const s = this.get(fp);
    if (!s || isBusy(s)) return;
    this.commit((m) => m.delete(fp));
  };

  prune = (fps: ReadonlySet<string>) => {
    const drop = [...this.snapshot].filter(([fp, s]) => !fps.has(fp) && !isKept(s)).map(([fp]) => fp);
    if (drop.length) this.commit((m) => drop.forEach((fp) => m.delete(fp)));
  };

  update = (fp: string, fix: string, patch: Patch | ((s: FixPanelState) => Patch)) => {
    const s = this.get(fp);
    if (!s || s.kind !== 'fix' || s.fix !== fix) return;
    const p = typeof patch === 'function' ? patch(s) : patch;
    this.commit((m) => m.set(fp, { ...s, ...p }));
  };
}

export function useDoctorPanels(): DoctorPanels {
  const [store] = React.useState(() => new PanelStore());
  const all = React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return React.useMemo(
    () => ({ all, get: store.get, open: store.open, close: store.close, prune: store.prune, update: store.update }),
    [all, store]
  );
}

/** The findings of fix panels with an op whose fp the report no longer has, as last shown. */
export function keptFindings(all: ReadonlyMap<string, PanelState>, findings: DoctorFinding[]): DoctorFinding[] {
  const have = new Set(findings.map((f) => f.fp));
  const out: DoctorFinding[] = [];
  for (const [fp, s] of all) if (isKept(s) && !have.has(fp)) out.push(s.finding);
  return out;
}

/** A fix that is applying (before its 202 too) or has an op: its card outlives its finding. */
function isKept(s: PanelState): s is FixPanelState {
  return s.kind === 'fix' && (s.busy || !!s.op);
}

/** The card's view of its panel: which one is open. */
export function panelOf(fp: string, s: PanelState | undefined): DoctorPanel | null {
  if (!s) return null;
  return s.kind === 'fix' ? { fp, kind: 'fix', fix: s.fix } : { fp, kind: 'mute' };
}
