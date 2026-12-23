import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { CatalogEntry } from '@portcullis/api';
import { HostEditor } from './host-editor';
import { hostDomains, hostRows } from '../../lib/instance/hosts';
import { AXE_RULES } from '../../test/test-render';
import { pageCatalog } from '../../test/fixtures/instance';

afterEach(cleanup);

const fixedNextcloud: CatalogEntry = {
  ...pageCatalog['nextcloud']!,
  manifest: { ...pageCatalog['nextcloud']!.manifest, hosts: { immutable: ['nextcloud'] } },
};
const hosts = { nextcloud: 'family.example.org', office: 'family-office.example.org' };
const domains = hostDomains('example.org', []);

/** The editor under a parent that holds its value (it is controlled). */
function Harness({ existing = true, onValue }: { existing?: boolean; onValue?: (v: Record<string, string>) => void }) {
  const rows = hostRows(fixedNextcloud, existing ? hosts : {}, existing, 'nextcloud-family');
  const [value, setValue] = React.useState(Object.fromEntries(rows.map((r) => [r.router, r.value])));
  return (
    <HostEditor
      rows={rows}
      domains={domains}
      value={value}
      existing={existing}
      onChange={(v) => {
        setValue(v);
        onValue?.(v);
      }}
    />
  );
}

describe('<HostEditor>', () => {
  it('fixed routers are read-only with their note', async () => {
    const seen: Record<string, string>[] = [];
    const { container } = render(<Harness onValue={(v) => seen.push(v)} />);
    const box = container.querySelector('#inst-hosts-editor')!;
    expect(box).toBeTruthy();

    const fixed = screen.getByLabelText<HTMLInputElement>(/^nextcloud/);
    expect(fixed).toHaveAttribute('id', 'host-nextcloud');
    expect(fixed).toHaveAttribute('data-host-router', 'nextcloud');
    expect(fixed).toHaveAttribute('readonly');
    expect(fixed).toHaveAttribute('data-immutable', '1');
    expect(fixed.value).toBe('family.example.org');
    // The lock and the reason, in words, tied to the field.
    expect(box.querySelector('label[for="host-nextcloud"]')).toHaveTextContent('nextcloud 🔒');
    const note = document.getElementById(fixed.getAttribute('aria-describedby')!)!;
    expect(note).toHaveTextContent(
      "Fixed: Nextcloud binds its data to this hostname; it can't change once the instance exists."
    );
    await userEvent.type(fixed, 'x');
    expect(fixed.value).toBe('family.example.org');

    const office = screen.getByLabelText<HTMLInputElement>('office');
    expect(office).toHaveAttribute('id', 'host-office');
    expect(office).toHaveAttribute('data-host-router', 'office');
    expect(office).not.toHaveAttribute('readonly');
    expect(office).not.toHaveAttribute('data-immutable');
    expect(office).toHaveAttribute('placeholder', 'office-family.example.org');
    await userEvent.clear(office);
    await userEvent.type(office, 'work.example.org');
    expect(office.value).toBe('work.example.org');
    expect(seen.at(-1)).toEqual({ nextcloud: 'family.example.org', office: 'work.example.org' });

    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('before the instance exists the immutable row is editable and says choose carefully', async () => {
    const { container } = render(<Harness existing={false} />);
    const input = screen.getByLabelText<HTMLInputElement>(/^nextcloud/);
    expect(input).not.toHaveAttribute('readonly');
    expect(input).not.toHaveAttribute('data-immutable');
    expect(container).toHaveTextContent(
      "Choose carefully: Nextcloud binds its data to this hostname; it can't change after creation."
    );
    expect(input).toHaveAttribute('placeholder', 'cloud-family.example.org');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
