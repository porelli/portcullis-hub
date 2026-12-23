import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { OptionField, type EditorOption, type Reading } from './option-field';
import { Editor } from './editor';
import { opt, renderEditor, serveEditors } from '../../../test/editor-render';
import { AXE_RULES } from '../../../test/test-render';
import { IMPERSONATING, makeSession } from '../../../../../packages/ui/test/session-fixture';

afterEach(cleanup);

function Field({ o, initial, seen, error, where = 'value', uid }: { o: EditorOption; initial: unknown; seen: Reading[]; error?: string; where?: string; uid?: string }) {
  const [v, setV] = React.useState<unknown>(initial);
  return (
    <OptionField o={o} error={error}>
      <Editor
        o={o}
        value={v}
        where={where}
        uid={uid}
        onChange={(r) => {
          seen.push(r);
          if (r.error === undefined) setV(r.value);
        }}
      />
    </OptionField>
  );
}

const GiB = 2 ** 30;

describe('<OptionField> and <Editor>', () => {
  it('each data-part renders and reports canonical values', async () => {
    serveEditors();
    const seen: Reading[] = [];
    const quota = opt('size', {
      key: 'quota',
      label: 'Quota',
      description: 'How much each person may store.',
      scope: 'person',
      privileged: true,
      applies: 'restart',
      effect: 'restart',
      warnings: ['Lowering it never deletes files.'],
    });
    const { container } = renderEditor(
      <>
        <Field o={quota} initial={10 * GiB} seen={seen} where="row" uid="r1" error="at most 1 TiB for users_samba" />
        <Field o={opt('bool', { key: 'tm', label: 'Time Machine', applies: 'live', effect: '' })} initial={true} seen={seen} />
      </>
    );
    const box = await screen.findByText('Quota').then((n) => n.closest('[data-opt]')!);
    expect(box).toHaveAttribute('data-opt', 'quota');
    expect(box).toHaveTextContent('per person');
    expect(box).toHaveTextContent('privileged');
    expect(box).toHaveTextContent('applies: after a restart');
    expect(box).toHaveTextContent('How much each person may store.');
    expect(box).toHaveTextContent('⚠ Lowering it never deletes files.');
    const err = box.querySelector('[data-err-for="quota"]')!;
    expect(err).toHaveAttribute('role', 'alert');
    expect(err).not.toHaveAttribute('hidden');
    expect(err).toHaveTextContent('at most 1 TiB for users_samba');

    const ed = box.querySelector('[data-ed="quota"]')!;
    expect(ed).toHaveAttribute('data-key', 'quota');
    expect(ed).toHaveAttribute('data-where', 'row');
    expect(ed).toHaveAttribute('data-uid', 'r1');
    for (const p of ['num', 'unit']) expect(ed.querySelector(`[data-part="${p}"]`)).toBeTruthy();
    const num = ed.querySelector<HTMLInputElement>('[data-part="num"]')!;
    await userEvent.clear(num);
    await userEvent.type(num, '20');
    expect(seen.at(-1)).toEqual({ value: 20 * GiB });

    const tm = container.querySelector('[data-opt="tm"]')!;
    expect(tm).toHaveTextContent('applies: at once');
    expect(tm.querySelector('[data-err-for="tm"]')).toHaveAttribute('hidden');
    expect(tm.querySelector('[data-ed="tm"]')).toHaveAttribute('data-where', 'value');
    expect(tm.querySelector('[data-ed="tm"]')).not.toHaveAttribute('data-uid');
    await userEvent.click(tm.querySelector('[data-part="bool"]')!);
    expect(seen.at(-1)).toEqual({ value: false });
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('routes each type to its editor', async () => {
    serveEditors();
    const types: [string, Partial<EditorOption>, unknown, string][] = [
      ['bool', {}, true, 'bool'],
      ['enum', { options: [{ value: 'a', label: 'A' }] }, 'a', 'enum'],
      ['multi_enum', { options: [{ value: 'a', label: 'A' }] }, [], 'multi'],
      ['size', { allow_unlimited: true }, GiB, 'unl'],
      ['duration', {}, 60, 'unit'],
      ['int', {}, 3, 'int'],
      ['list', {}, [], 'lines'],
      ['groups', {}, [], 'lines'],
      ['users', {}, [], 'lines'],
      ['table', {}, null, 'json'],
      ['string', {}, 'x', 'text'],
      ['path', {}, '/srv', 'text'],
      ['group', {}, '', 'text'],
    ];
    const { container } = renderEditor(
      <>
        {types.map(([t, o, v]) => (
          <Editor key={t} o={opt(t, { key: 'k_' + t, ...o })} value={v} where="value" onChange={() => {}} />
        ))}
      </>
    );
    await screen.findByLabelText('The bool');
    for (const [t, , , part] of types) {
      expect(container.querySelector(`[data-ed="k_${t}"] [data-part="${part}"]`), t).toBeTruthy();
    }
  });

  it('tags records, secrets and a value fixed after the first start; read-only says why', async () => {
    serveEditors({}, makeSession({ impersonation: IMPERSONATING }));
    const { container } = renderEditor(
      <>
        <OptionField o={opt('records', { key: 'shares', label: 'Shares', applies: 'reload' })} />
        <OptionField o={opt('secret', { key: 'pw', label: 'Admin password' })} />
        <OptionField o={opt('enum', { key: 'profile', label: 'Memory profile', fixed_after_start: true, scope: 'group' })} needs={['Database', 'Cache']} />
        <OptionField o={opt('string', { key: 'e', label: 'Email', scope: 'person_entered' })}>
          <Editor o={opt('string', { key: 'e' })} value="" where="value" onChange={() => {}} />
        </OptionField>
      </>
    );
    await screen.findByText('Shares');
    expect(container.querySelector('[data-opt="shares"]')).toHaveTextContent('records');
    expect(container.querySelector('[data-opt="shares"]')).toHaveTextContent('applies: after a reload');
    expect(container.querySelector('[data-opt="pw"]')).toHaveTextContent('secret');
    const p = container.querySelector('[data-opt="profile"]')!;
    expect(p).toHaveTextContent('🔒 fixed after the first start');
    expect(p).toHaveTextContent('per group');
    expect(p).toHaveTextContent('Needs Database, Cache.');
    expect(p.querySelectorAll('em')).toHaveLength(2);
    const e = container.querySelector('[data-opt="e"]')!;
    expect(e).toHaveTextContent('entered by each person');
    expect(e.querySelector('[data-part="text"]')).toBeDisabled();
    expect(e).toHaveTextContent('Read-only while impersonating');
  });
});
