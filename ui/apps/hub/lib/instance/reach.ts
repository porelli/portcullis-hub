/**
 * The Access tab's reach editor (contract §11; the old loadReach /
 * saveReach): the form an instance's reach shows as, the PUT body it
 * sends and the confirm's words.
 *
 * Never wider than chosen: the body holds exactly the boxes ticked. An
 * empty Through stays [] (nobody can reach it), never "every provider";
 * a VPN-only instance saved with no provider shows no box ticked (the old
 * UI ticked "every VPN provider" there, which a re-save would have
 * widened). Only an instance on the internet shows "every VPN provider"
 * ticked, the old default, and the confirm names it.
 */
import type { ReachView, VPNView } from '@portcullis/api';

export interface ReachForm {
  mode: 'internet' | 'vpn';
  /** The ticked boxes: '*' and/or provider ids. */
  via: string[];
  publicLinks: boolean;
}

export const BUILTIN = 'builtin';
export const ANY = '*';

/** The live providers' ids, the built-in first (the old vpnLiveIds). */
export function liveIds(v: VPNView): string[] {
  const out: string[] = [];
  if (v.builtin) out.push(BUILTIN);
  for (const p of v.providers || []) if (p.wired) out.push(p.id);
  return out;
}

/** A provider's words (the old label()). */
export function providerLabel(v: VPNView, id: string): string {
  if (id === BUILTIN) return 'Portcullis VPN (built-in)';
  return (v.providers || []).find((p) => p.id === id)?.label || id;
}

/** "Public links stay on the internet" shows in server mode only. */
export function serverMode(v: VPNView): boolean {
  return v.mode === 'server';
}

/** The saved reach as the form shows it. */
export function reachForm(v: VPNView, id: string): ReachForm {
  const r = (v.reach || {})[id];
  if (!r || r.mode !== 'vpn') return { mode: 'internet', via: [ANY], publicLinks: !!r?.public_links };
  return { mode: 'vpn', via: [...(r.via || [])], publicLinks: !!r.public_links };
}

/** The PUT body (the old saveReach's): via only for VPN-only, ['*'] when "every" is ticked. */
export function reachBody(v: VPNView, f: ReachForm): ReachView {
  let via: string[] = [];
  if (f.mode === 'vpn') {
    if (f.via.includes(ANY)) via = [ANY];
    else via = liveIds(v).filter((pid) => f.via.includes(pid));
  }
  return { mode: f.mode, via, public_links: serverMode(v) && f.publicLinks };
}

/** Whether two forms send the same body (the leave guard's "changed"). */
export function sameReach(v: VPNView, a: ReachForm, b: ReachForm): boolean {
  const x = reachBody(v, a);
  const y = reachBody(v, b);
  return x.mode === y.mode && !!x.public_links === !!y.public_links && (x.via || []).join(',') === (y.via || []).join(',');
}

/**
 * Whether the body reaches further than the saved reach (the confirm's red
 * approve): VPN-only back to the internet, a VPN-only via not within the
 * saved one (a new provider, or a subset to "every VPN provider"), or
 * public links turning on.
 */
export function widensReach(saved: ReachForm, body: ReachView): boolean {
  if (body.public_links && !saved.publicLinks) return true;
  if (saved.mode !== 'vpn') return false;
  if (body.mode !== 'vpn') return true;
  if (saved.via.includes(ANY)) return false;
  return (body.via || []).some((pid) => !saved.via.includes(pid));
}

function andList(xs: string[]): string {
  if (xs.length <= 1) return xs.join('');
  return xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1];
}

/** The confirm's words: the old 'Make <id> reachable <what>? It restarts.' as the mockup draws it. */
export function reachConfirm(v: VPNView, id: string, body: ReachView): { title: string; body: string } {
  if (body.mode !== 'vpn') return { title: 'Make ' + id + ' reachable from the internet?', body: 'It restarts.' };
  const via = body.via || [];
  const providers =
    via[0] === ANY
      ? 'every VPN provider'
      : via.length
        ? andList(via.map((pid) => providerLabel(v, pid)))
        : 'no provider (nobody can reach it)';
  return { title: 'Make ' + id + ' reachable only through the VPN?', body: 'Only through ' + providers + '. It restarts.' };
}
