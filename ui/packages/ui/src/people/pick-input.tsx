'use client';

/**
 * <PickInput>: a person or group field with the directory's names as a
 * <datalist> (the old data-pick fields, PortcullisPicker). Its source is the
 * shared directory read (pickSource(useDirectory().data)); the field's
 * problem (pickProblem) shows under it as role="alert" once the field was
 * left or typed in, never while the directory is still loading.
 */
import * as React from 'react';
import { Input } from '../input';
import { Label } from '../label';
import { useDirectory, pickSource } from './directory';
import { pickMatches, pickProblem, pickCanonical, type PickKind, type PickProblem } from './pick';

export type PickInputProps = {
  kind: PickKind;
  /** A member of an app's population: protected people are never offered, and refused. */
  population?: boolean;
  /**
   * Names left out of the list. Every line of every entry counts: a
   * textarea caller must leave out the line being edited.
   */
  exclude?: readonly string[];
  value: string;
  onChange: (value: string) => void;
  id?: string;
  label: React.ReactNode;
  disabled?: boolean;
  name?: string;
};

function problemText(kind: PickKind, problem: PickProblem, value: string, canonical: string): string {
  const v = value.trim();
  switch (problem) {
    case 'empty':
      return kind === 'person' ? 'Pick someone from the list.' : 'Choose a group.';
    case 'unknown':
      return kind === 'person' ? 'No such person.' : 'No group of that name in the directory.';
    case 'case':
      return `Did you mean ${canonical}?`;
    case 'refused':
      return `${canonical || v} can't be picked here.`;
    default:
      return '';
  }
}

export function PickInput({
  kind,
  population = false,
  exclude,
  value,
  onChange,
  id,
  label,
  disabled,
  name,
}: PickInputProps) {
  const autoId = React.useId();
  const inputId = id || 'pick-' + autoId.replace(/[^a-zA-Z0-9_-]/g, '');
  const listId = inputId + '-list';
  const alertId = inputId + '-problem';
  const dir = useDirectory();
  const src = React.useMemo(() => pickSource(dir.data), [dir.data]);
  const [touched, setTouched] = React.useState(false);

  const population_ = kind === 'person' && population;
  const options = pickMatches(kind, value, src, exclude ?? [], {
    population: population_,
  });
  const problem: PickProblem = dir.data ? pickProblem(kind, value, src, { population: population_ }) : '';
  const shown = touched ? problem : '';
  const text = shown ? problemText(kind, shown, value, pickCanonical(kind, value, src)) : '';

  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={inputId}>{label}</Label>
      <Input
        id={inputId}
        name={name}
        list={listId}
        autoComplete="off"
        data-pick={kind}
        data-pick-population={population_ ? '' : undefined}
        value={value}
        disabled={disabled}
        aria-invalid={text ? true : undefined}
        aria-describedby={text ? alertId : undefined}
        onChange={(e) => {
          setTouched(true);
          onChange(e.target.value);
        }}
        onBlur={() => setTouched(true)}
      />
      <datalist id={listId}>
        {options.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
      {text ? (
        <p id={alertId} role="alert" className="text-sm text-danger">
          {text}
        </p>
      ) : null}
    </div>
  );
}
