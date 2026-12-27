'use client';

/**
 * Small pieces the groups list and a group's page share: the kind tag
 * (a word, rule-based with its Zap icon), the "Gives access to" line and
 * the mark tags (an icon plus a word: never colour alone).
 */
import * as React from 'react';
import { Zap } from 'lucide-react';
import { Badge, cn } from '@portcullis/ui';
import { HubLink } from '../person/apps-card';
import { MARK_WORDS, type DirGroup, type Mark, type Tone } from '../../lib/groups/rows';
import { permLabel } from '../../lib/groups/impact';

export type GroupKind = 'rule-based' | 'manual' | 'built-in';

export function groupKind(g: Pick<DirGroup, 'builtin' | 'rule'>): GroupKind {
  return g.builtin ? 'built-in' : g.rule ? 'rule-based' : 'manual';
}

const KIND_VARIANT = { 'rule-based': 'info', manual: 'success', 'built-in': 'secondary' } as const;

export function KindTag({ g }: { g: Pick<DirGroup, 'builtin' | 'rule'> }) {
  const k = groupKind(g);
  return (
    <Badge variant={KIND_VARIANT[k]} data-kind={k} className="gap-1 whitespace-nowrap">
      {k === 'rule-based' ? <Zap className="size-3" aria-hidden="true" /> : null}
      {k}
    </Badge>
  );
}

const TONE_VARIANT: Record<Tone, 'info' | 'warn' | 'danger' | 'success' | 'secondary'> = {
  info: 'info',
  warn: 'warn',
  bad: 'danger',
  ok: 'success',
  off: 'secondary',
};

/** A membership mark: its icon and its word. */
export function MarkTag({ mark, className }: { mark: Mark; className?: string }) {
  const m = MARK_WORDS[mark];
  const Icon = m.icon;
  return (
    <Badge variant={TONE_VARIANT[m.tone]} data-mark={mark} className={cn('gap-1 whitespace-nowrap', className)}>
      <Icon className="size-3" aria-hidden="true" />
      {m.word}
    </Badge>
  );
}

const enc = encodeURIComponent;

/** An app id's name (the directory's suggestions name enabled apps), else the id. */
export function appName(id: string, names: ReadonlyMap<string, string>): string {
  return names.get(id) || id;
}

/** The app id → name map of a directory view (administrators get the suggestions). */
export function appNames(dir: { suggestions?: { app: string; app_name: string }[] }): Map<string, string> {
  return new Map((dir.suggestions || []).filter((s) => s.app_name).map((s) => [s.app, s.app_name]));
}

/** The groups a delegated permission names (permissions: perm → group). */
export function permsOf(group: string, permissions: Record<string, string> | undefined): string[] {
  return Object.entries(permissions || {})
    .filter(([, g]) => g === group)
    .map(([p]) => p);
}

/**
 * What the group gives: its apps (Hub links for administrators), its
 * delegated permissions, or the administrators' everything.
 */
export function GivesAccess({
  g,
  admin,
  names,
  permissions,
}: {
  g: DirGroup;
  admin: boolean;
  names: ReadonlyMap<string, string>;
  permissions?: Record<string, string>;
}) {
  if (g.name === 'lldap_admin') return <>everything (administrators)</>;
  const apps = g.used_by || [];
  const perms = permsOf(g.name, permissions);
  if (!apps.length && !perms.length) return g.admin ? <>administrators</> : <span className="text-text-muted">—</span>;
  return (
    <>
      {apps.map((id, i) => (
        <React.Fragment key={id}>
          {i ? ', ' : ''}
          {admin ? <HubLink path={`/apps/instance/?id=${enc(id)}`}>{appName(id, names)}</HubLink> : appName(id, names)}
        </React.Fragment>
      ))}
      {perms.length ? `${apps.length ? '; ' : ''}${perms.map(permLabel).join(', ')} (permissions)` : null}
    </>
  );
}
