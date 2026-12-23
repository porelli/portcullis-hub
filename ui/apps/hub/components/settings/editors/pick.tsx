'use client';

/**
 * <Pick kind>: a group or person field (data-pick="group|person"; a
 * population's person field, which a protected account never is a member
 * of, data-pick-population) with the old PortcullisPicker's combobox
 * over GET /api/directory (useDirectory, read once a picker is first
 * focused), or over the items given (a privileged option's group
 * choices, the panel's directory groups).
 *
 * Matching is a case-insensitive substring (people: username, display
 * name, email; groups: name), a name prefix first, at most PICK_MAX. ↑/↓
 * move (refused ones are only shown, with why), Enter chooses, Esc
 * closes, a click chooses. Choosing sets the name (the field still takes
 * typed text). multi: a textarea, one name per line; choosing completes
 * the caret's line, and the other lines are left out of the list.
 */
import * as React from 'react';
import type { DirectoryGroup } from '@portcullis/api';
import { cn } from '@portcullis/ui';
import { useDirectory } from '../../../lib/apps/queries';
import { useEditorOff } from './option-field';

export const PICK_MAX = 8;

export type PickItem = {
  value: string;
  /** The words after the name: "Anna Bianchi · anna@example.org", "rule-based". */
  sub?: string;
  /** Other words it matches by (a person's display name and email). */
  terms?: string[];
  disabled?: boolean;
  reason?: string;
};

const lower = (s: unknown) => String(s == null ? '' : s).toLowerCase();

/** A directory group's kind, as the old picker named it. */
export function groupKind(g: Pick<DirectoryGroup, 'rule' | 'builtin' | 'admin'>): string {
  const k = g.rule ? 'rule-based' : g.builtin ? 'built-in' : 'manual';
  return g.admin ? k + ', administrators' : k;
}

function score(it: PickItem, q: string): number {
  if (!q) return 0;
  const fields = [it.value, ...(it.terms || [])].map(lower);
  if (fields[0]!.startsWith(q)) return 1;
  if (fields.some((f) => f.startsWith(q))) return 2;
  if (fields.some((f) => f.includes(q))) return 3;
  return -1;
}

/** The items matching q, none in ex (lowercased names), best first, at most PICK_MAX (the old matchItems). */
export function matchItems(items: PickItem[], q: string, ex: Set<string>): PickItem[] {
  const ql = lower(q);
  const out: { it: PickItem; s: number; i: number }[] = [];
  items.forEach((it, i) => {
    if (!it.value || ex.has(lower(it.value))) return;
    const s = score(it, ql);
    if (s >= 0) out.push({ it, s, i });
  });
  out.sort((a, b) => a.s - b.s || a.i - b.i);
  return out.slice(0, PICK_MAX).map((x) => x.it);
}

/** The {start, end} offsets of the line holding caret. */
function lineOf(v: string, c: number) {
  const start = v.lastIndexOf('\n', c - 1) + 1;
  let end = v.indexOf('\n', c);
  if (end < 0) end = v.length;
  return { start, end };
}

/** The next choosable option ↓ (down) or ↑ moves to; active when none is. */
function nextActive(items: PickItem[], active: number, down: boolean): number {
  const n = items.length;
  let i = active;
  for (let k = 0; k < n; k++) {
    i = down ? (i + 1) % n : i <= 0 ? n - 1 : i - 1;
    if (!items[i]!.disabled) return i;
  }
  return active;
}

type FieldAttrs = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'list'> &
  Record<`data-${string}`, string | undefined>;

export interface PickProps extends FieldAttrs {
  kind: 'group' | 'person';
  value: string;
  /** The text; picked: the name chosen from the list (the old change event's detail). */
  onChange: (value: string, picked?: string) => void;
  /** The field's accessible name (also the list's). */
  label: string;
  /** A person field of an app's population (no protected account). */
  population?: boolean;
  /** One name per line (a textarea). */
  multi?: boolean;
  rows?: number;
  /** The names to list instead of the directory's. */
  items?: PickItem[];
  /** Names left out (any case). */
  exclude?: string[];
}

export function Pick({
  kind,
  value,
  onChange,
  label,
  population,
  multi,
  rows = 3,
  items,
  exclude,
  className,
  disabled,
  ...rest
}: PickProps) {
  const [used, setUsed] = React.useState(false);
  // Inert while writes are refused (an impersonation), whatever the caller passes: fails closed.
  const off = useEditorOff(disabled);
  const dir = useDirectory(used && !items);
  const [open, setOpen] = React.useState(false);
  const [active, setActive] = React.useState(-1);
  const [caret, setCaret] = React.useState(0);
  const ref = React.useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const pendingCaret = React.useRef<number | null>(null);
  const listId = React.useId();

  const source: PickItem[] = React.useMemo(() => {
    if (items) return items;
    const d = dir.data;
    if (!d) return [];
    if (kind === 'group') return (d.groups || []).map((g) => ({ value: g.name, sub: groupKind(g) }));
    return (d.users || [])
      .filter((u) => !(population && u.protected))
      .map((u) => ({
        value: u.username,
        terms: [u.display_name || '', u.email || ''],
        sub: [u.display_name, u.email].filter(Boolean).join(' · '),
      }));
  }, [items, dir.data, kind, population]);

  const line = multi ? lineOf(value, Math.min(caret, value.length)) : { start: 0, end: value.length };
  const q = value.slice(line.start, line.end).trim();
  const ex = new Set((exclude || []).map(lower));
  if (multi) {
    (value.slice(0, line.start) + '\n' + value.slice(line.end)).split('\n').forEach((l) => {
      if (l.trim()) ex.add(lower(l.trim()));
    });
  }
  const shown = open && q ? matchItems(source, q, ex) : [];
  const expanded = shown.length > 0;

  React.useLayoutEffect(() => {
    if (pendingCaret.current !== null && ref.current) {
      ref.current.setSelectionRange(pendingCaret.current, pendingCaret.current);
      pendingCaret.current = null;
    }
  });

  const close = () => {
    setOpen(false);
    setActive(-1);
  };
  const readCaret = (el: HTMLInputElement | HTMLTextAreaElement) =>
    setCaret(el.selectionStart == null ? el.value.length : el.selectionStart);

  const choose = (i: number) => {
    const it = shown[i];
    if (!it || it.disabled) return;
    let next = it.value;
    if (multi) {
      next = value.slice(0, line.start) + it.value + value.slice(line.end);
      const c = line.start + it.value.length;
      pendingCaret.current = c;
      setCaret(c);
    }
    close();
    onChange(next, it.value);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!expanded) {
        if (e.key === 'ArrowDown' && (!multi || e.altKey || q)) {
          e.preventDefault();
          setOpen(true);
          setActive(-1);
        }
        return;
      }
      e.preventDefault();
      const i = nextActive(shown, active, e.key === 'ArrowDown');
      if (i !== active) setActive(i);
    } else if (e.key === 'Enter' && expanded && active >= 0) {
      e.preventDefault();
      e.stopPropagation();
      choose(active);
    } else if (e.key === 'Escape' && expanded) {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab' && expanded) {
      close();
    }
  };

  const common = {
    ref,
    // A textarea takes no combobox role (ARIA in HTML): it stays a
    // multi-line textbox with list autocompletion over the same listbox.
    role: multi ? undefined : 'combobox',
    'aria-label': label,
    'aria-autocomplete': 'list' as const,
    'aria-expanded': multi ? undefined : expanded,
    'aria-controls': listId,
    'aria-activedescendant': expanded && active >= 0 ? listId + '-o' + active : undefined,
    autoComplete: 'off',
    spellCheck: false,
    'data-pick': kind,
    'data-pick-population': population ? '' : undefined,
    value,
    disabled: off,
    onFocus: () => setUsed(true),
    onBlur: close,
    onKeyDown,
    onClick: (e: React.MouseEvent<HTMLInputElement | HTMLTextAreaElement>) => readCaret(e.currentTarget),
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      readCaret(e.target);
      setOpen(true);
      setActive(-1);
      onChange(e.target.value);
    },
    className: cn(
      'w-full rounded border border-border bg-surface px-3 py-2 text-sm text-text placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50',
      className
    ),
    style: { minHeight: 'var(--pc-touch)' },
  };

  return (
    <span className="relative block min-w-0">
      {multi ? (
        <textarea rows={rows} {...(rest as React.TextareaHTMLAttributes<HTMLTextAreaElement>)} {...common} />
      ) : (
        <input type="text" {...rest} {...common} />
      )}
      <ul
        id={listId}
        role="listbox"
        aria-label={label}
        hidden={!expanded}
        onMouseDown={(e) => e.preventDefault()}
        className="absolute left-0 z-20 mt-1 max-h-72 min-w-[14rem] overflow-auto rounded border border-border bg-surface py-1 shadow-lg"
      >
        {shown.map((it, i) => (
          <li
            key={it.value}
            id={listId + '-o' + i}
            role="option"
            aria-selected={i === active}
            aria-disabled={it.disabled ? true : undefined}
            onMouseMove={() => i !== active && !it.disabled && setActive(i)}
            onClick={() => choose(i)}
            className={cn(
              'flex cursor-pointer flex-col px-3 py-2 text-sm',
              i === active && 'bg-surface-2',
              it.disabled && 'cursor-not-allowed text-text-muted'
            )}
            style={{ minHeight: 'var(--pc-touch)' }}
          >
            <span>
              <span className="font-mono">{it.value}</span>
              {it.sub && <span className="text-text-muted"> {it.sub}</span>}
            </span>
            {it.disabled && it.reason && <span className="text-xs text-danger-text">{it.reason}</span>}
          </li>
        ))}
      </ul>
    </span>
  );
}
