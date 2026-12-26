'use client';

/**
 * <GroupsInput value onChange placeholder>: a mail domain's groups as the
 * free-text field the notes keep (ruling 7: no group picker). The admin
 * types comma-separated names (data-mail-groups on the <input>); each name
 * shows as a removable chip under it, as text (Review Focus 4: a group
 * "team_b<x>" is never markup). onChange gets the names as an array:
 * split on commas, trimmed, empties dropped (the old act()'s split).
 *
 * The typed text is kept as typed (a trailing comma stays while typing);
 * a new `value` from outside that reads differently replaces it.
 */
import * as React from 'react';
import { X } from 'lucide-react';
import { Input } from '@portcullis/ui';

/** "a, ,b ,, c" → ["a", "b", "c"]. */
export function splitGroups(s: string): string[] {
  return String(s || '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export interface GroupsInputProps {
  value: readonly string[];
  onChange: (groups: string[]) => void;
  /** groupsHint(domain): who gets an address while it is empty. */
  placeholder: string;
  id?: string;
  disabled?: boolean;
  'aria-label'?: string;
  'aria-describedby'?: string;
  /** The id of the message saying why the Hub refused these groups (aria-invalid then). */
  errorId?: string;
  className?: string;
}

export function GroupsInput({
  value,
  onChange,
  placeholder,
  id,
  disabled = false,
  errorId,
  className,
  ...aria
}: GroupsInputProps) {
  const [text, setText] = React.useState(() => value.join(', '));
  // A value from outside (a refetch, a discard) that reads differently replaces the text.
  const [seen, setSeen] = React.useState(value);
  if (value !== seen) {
    setSeen(value);
    if (!same(value, splitGroups(text))) setText(value.join(', '));
  }
  const groups = splitGroups(text);

  const edit = (t: string) => {
    setText(t);
    onChange(splitGroups(t));
  };
  const remove = (i: number) => {
    const next = groups.filter((_, j) => j !== i);
    setText(next.join(', '));
    onChange(next);
  };

  return (
    <div className={className}>
      <Input
        id={id}
        data-mail-groups=""
        value={text}
        placeholder={placeholder}
        disabled={disabled}
        autoComplete="off"
        spellCheck={false}
        aria-label={aria['aria-label']}
        aria-describedby={aria['aria-describedby']}
        aria-invalid={errorId ? true : undefined}
        aria-errormessage={errorId}
        onChange={(e) => edit(e.target.value)}
      />
      {groups.length > 0 ? (
        <ul data-mail-group-chips="" aria-label="Groups" className="mt-1.5 flex flex-wrap gap-1.5">
          {groups.map((g, i) => (
            <li
              key={i + ':' + g}
              data-mail-group-chip={g}
              className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-surface-2 py-0.5 pl-2.5 pr-0.5 font-mono text-xs"
            >
              <span className="min-w-0 break-all">{g}</span>
              <button
                type="button"
                disabled={disabled}
                aria-label={'Remove ' + g}
                onClick={() => remove(i)}
                className="inline-flex h-6 w-6 items-center justify-center rounded-full text-text-muted hover:bg-surface hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:pointer-events-none disabled:opacity-50"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
