import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, within, cleanup, fireEvent } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { linkHref } from '../../test/test-render';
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

  it('coded warnings link the setting', async () => {
    const shared =
      'setting data_dir mounts host path /srv/nextcloud, as instance nextcloud-family did: the two instances share that directory unless you change it';
    const r = {
      ...updated(),
      op: 'restore',
      result: { archive: 'nextcloud-family/2026-12-22T1141.tar.zst', instance: 'nextcloud-copy' },
      warnings: [shared, 'the folder value of media was cleared: folder photos is gone', 'volume x emptied'],
      warning_details: [
        { text: shared, code: 'path_shared' as const, setting: 'data_dir', path: '/srv/nextcloud' },
        { text: 'the folder value of media was cleared: folder photos is gone', code: 'folder_ref_dropped' as const },
        { text: 'volume x emptied', code: 'volume_emptied' as const, setting: 'not_linked', volume: 'x' },
      ],
    };
    const onLeave = vi.fn();
    const { container } = render(<OpResult record={r} instance="nextcloud-family" onLeave={onLeave} />);
    const items = within(screen.getByRole('list', { name: 'Warnings' })).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([shared + ' Setting data_dir', r.warnings[1], r.warnings[2]]);
    // The restore's own instance (restore as new: the new one), the option to open.
    const link = within(items[0]!).getByRole('link', { name: 'Setting data_dir' });
    expect(linkHref(link)).toBe('/apps/instance/?id=nextcloud-copy&tab=settings&opt=data_dir');
    // A folder_ref_dropped without a setting, any other code: text only.
    expect(within(items[1]!).queryByRole('link')).toBeNull();
    expect(within(items[2]!).queryByRole('link')).toBeNull();
    link.addEventListener('click', (e) => e.preventDefault());
    fireEvent.click(link);
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect((await axe(container, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
    cleanup();

    // A restore here: the sheet's instance; a folder_ref_dropped with its setting links too.
    render(
      <OpResult
        record={{
          ...updated(),
          op: 'restore',
          result: { archive: 'gitea/a.tar' },
          warnings: ['w'],
          warning_details: [{ text: 'w', code: 'folder_ref_dropped', setting: 'repos' }],
        }}
        instance="gitea"
      />
    );
    expect(linkHref(screen.getByRole('link', { name: 'Setting repos' }))).toBe(
      '/apps/instance/?id=gitea&tab=settings&opt=repos'
    );
  });

  it('passes axe', async () => {
    const { container } = render(<OpResult record={updated()} />);
    expect((await axe(container, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
  });
});
