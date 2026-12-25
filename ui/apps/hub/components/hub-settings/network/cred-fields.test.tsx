/**
 * Plan 7b Task 6: <CredFields> (was index.html's credFields): one labelled
 * password input per provider field, required or optional, and the
 * write-only line; the values are the caller's (controlled), never kept here.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES } from '../../../test/test-render';
import { CredFields } from './cred-fields';
import { PROVIDERS } from './test-helpers';

afterEach(cleanup);

const route53 = PROVIDERS.find((p) => p.id === 'route53')!;

describe('<CredFields>', () => {
  it('one password input per field, controlled by the caller', async () => {
    const onChange = vi.fn();
    const first = React.createRef<HTMLInputElement>();
    const { container } = render(
      <CredFields provider="route53" fields={route53.fields} draft={{ access_key_id: 'AKIA' }} onChange={onChange} firstRef={first} />
    );
    const inputs = [...container.querySelectorAll<HTMLInputElement>('input[data-cred]')];
    expect(inputs.map((i) => [i.dataset.cred, i.type, i.autocomplete, i.required, i.placeholder])).toEqual([
      ['access_key_id', 'password', 'off', true, 'required'],
      ['secret_access_key', 'password', 'off', true, 'required'],
      ['hosted_zone_id', 'password', 'off', false, 'optional'],
    ]);
    // Final review I1: never offered to, generated or saved by the browser's
    // password store or a password manager.
    for (const i of inputs) {
      expect(i.getAttribute('autocomplete')).toBe('off');
      expect(i.hasAttribute('data-1p-ignore')).toBe(true);
      expect(i.getAttribute('data-lpignore')).toBe('true');
      expect(i.hasAttribute('data-bwignore')).toBe(true);
      expect(i.getAttribute('data-form-type')).toBe('other');
    }
    expect(screen.getByLabelText('Hosted zone ID (optional)')).toBe(inputs[2]);
    expect(inputs[0]!.value).toBe('AKIA');
    expect(inputs[1]!.value).toBe('');
    expect(first.current).toBe(inputs[0]);
    expect(container.textContent).toContain(
      "Write-only: it goes to core's domains service (encrypted at rest), is cleared from this form at once and never shown again."
    );
    expect(container.querySelector('svg.lucide-lock')).not.toBeNull();
    await userEvent.type(inputs[1]!, 'x');
    expect(onChange).toHaveBeenCalledWith('secret_access_key', 'x');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
