'use client';

/**
 * <Editor o value where uid>: the editor of one value of o, by its type
 * (the old editorHtml), inside data-ed="<key>" data-key data-where (where
 * the value goes: "value" (an instance option), "default", "row" with
 * data-uid, "record", "entry", "setup") — the frame the Settings tab,
 * records, rows and the setup form (3d) share.
 *
 * Secrets (<SecretEditor>), records and verified_email have their own
 * parts: none here.
 */
import * as React from 'react';
import { BoolEditor } from './bool';
import { EnumEditor } from './enum';
import { IntEditor } from './int';
import { JsonEditor } from './json';
import { LinesEditor } from './lines';
import { MultiEditor } from './multi';
import type { EditorProps } from './option-field';
import { DurationEditor, SizeEditor } from './size';
import { TextEditor } from './text';

/** The editor of an option's type (text for any other). */
export function TypeEditor(p: EditorProps) {
  switch (p.o.type) {
    case 'bool':
      return <BoolEditor {...p} />;
    case 'enum':
      return <EnumEditor {...p} />;
    case 'multi_enum':
      return <MultiEditor {...p} />;
    case 'size':
      return <SizeEditor {...p} />;
    case 'duration':
      return <DurationEditor {...p} />;
    case 'int':
      return <IntEditor {...p} />;
    case 'list':
    case 'groups':
    case 'users':
      return <LinesEditor {...p} />;
    case 'table':
      return <JsonEditor {...p} />;
    default:
      return <TextEditor {...p} />;
  }
}

export interface EditorBoxProps extends EditorProps {
  where: string;
  uid?: string;
  className?: string;
}

export function Editor({ where, uid, className, ...p }: EditorBoxProps) {
  return (
    <span data-ed={p.o.key} data-key={p.o.key} data-where={where} data-uid={uid || undefined} className={className || 'block min-w-0'}>
      <TypeEditor {...p} />
    </span>
  );
}
