import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, within, cleanup } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { OpResult } from './op-result';
import { updated } from './test-fixtures';

afterEach(cleanup);

describe('<OpResult>', () => {
  it('results use the old labels', () => {
    const r = {
      ...updated(),
      result: {
        archive: 'nextcloud-family/2026-12-22T0741.tar.zst',
        backup: 'nextcloud-family/2026-12-22T0740-pre.tar.zst',
        pre_restore_backup: 'nextcloud-family/2026-12-22T0739-pre-restore.tar.zst',
        instance: 'nextcloud-family',
        groups_created: 'users_nextcloud-family, admin_nextcloud-family',
        custom_key: 'kept as it is',
        empty: '',
      },
      warnings: ['the template dropped the setting SMTP_PORT'],
    };
    const { container } = render(<OpResult record={r} />);
    const dl = container.querySelector('dl[aria-label="Result"]')!;
    // Sorted by key, an empty value left out, an unknown key by its name.
    expect(Array.from(dl.querySelectorAll('dt')).map((d) => d.textContent)).toEqual([
      'Archive',
      'Automatic backup',
      'custom_key',
      'Groups created',
      'Instance',
      'Pre-restore backup',
    ]);
    expect(within(dl as HTMLElement).getByText('nextcloud-family/2026-12-22T0741.tar.zst').tagName).toBe('CODE');
    // Then the warnings.
    expect(within(screen.getByRole('list', { name: 'Warnings' })).getByRole('listitem')).toHaveTextContent(
      'the template dropped the setting SMTP_PORT'
    );
  });

  it('a failed op shows nothing; a stopped one only its warnings', () => {
    const { container, rerender } = render(
      <OpResult record={{ ...updated(), ok: false, error: 'boom', result: { backup: 'x' }, warnings: ['w'] }} />
    );
    expect(container).toBeEmptyDOMElement();
    rerender(
      <OpResult
        record={{ ...updated(), ok: false, stopped_at: updated().at, result: { backup: 'x' }, warnings: ['kept the old network'] }}
      />
    );
    expect(screen.queryByText('Automatic backup')).toBeNull();
    expect(screen.getByRole('list', { name: 'Warnings' })).toHaveTextContent('kept the old network');
  });

  it('passes axe', async () => {
    const { container } = render(<OpResult record={updated()} />);
    expect((await axe(container, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
  });
});
