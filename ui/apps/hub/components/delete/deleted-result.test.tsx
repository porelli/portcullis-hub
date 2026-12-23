import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, within, act } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { DeletedResult, DeletedResultsProvider, useDeletedResult, type DeletedResultValue } from './deleted-result';
import { AXE_RULES } from '../../test/test-render';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

afterEach(() => cleanup());

const ARCHIVE = 'nextcloud-family/2026-12-22T0812.tar.zst';

describe('<DeletedResult>', () => {
  it('result page: backup line, warnings, no-backup line', async () => {
    const { container } = render(
      <DeletedResult
        id="nextcloud-family"
        result={{
          name: 'Nextcloud · Family',
          backup: ARCHIVE,
          warnings: ['admin_nextcloud-family kept: it is used by the policy of paperless.'],
          noBackup: false,
        }}
      />
    );
    const box = document.getElementById('inst-del-result')!;
    expect(box).toHaveTextContent('Deleted Nextcloud · Family (nextcloud-family).');
    expect(within(box).getByText('nextcloud-family', { selector: '.font-mono' })).toBeTruthy();
    expect(box).toHaveTextContent(
      `Automatic backup: ${ARCHIVE} — listed on the Backups page; it can be restored into a new instance.`
    );
    expect(within(box).getByText(ARCHIVE, { selector: '.font-mono' })).toBeTruthy();
    expect(within(box).getByRole('heading', { name: 'Warnings' })).toBeTruthy();
    expect(within(box).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'admin_nextcloud-family kept: it is used by the policy of paperless.',
    ]);
    const back = within(box).getByRole('link', { name: 'Back to Apps' });
    expect(back.getAttribute('href')).toMatch(/^\/apps\/?$/);
    expect(back).toHaveAttribute('data-goto-tab', 'apps');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    render(<DeletedResult id="gitea" result={{ name: 'Gitea', warnings: [], noBackup: true }} />);
    const none = document.getElementById('inst-del-result')!;
    expect(none).toHaveTextContent('Deleted Gitea (gitea).');
    expect(none).toHaveTextContent('No backup was taken (as you chose): its data is gone for good.');
    expect(none).not.toHaveTextContent('Automatic backup');
    expect(within(none).queryByRole('heading', { name: 'Warnings' })).toBeNull();
  });

  it('kept in memory per id', () => {
    let setFamily: ((v: DeletedResultValue) => void) | null = null;
    function Probe({ id }: { id: string }) {
      const r = useDeletedResult(id);
      if (id === 'nextcloud-family') setFamily = r.set;
      return <span data-probe={id}>{r.result ? r.result.name : 'none'}</span>;
    }
    render(
      <DeletedResultsProvider>
        <Probe id="nextcloud-family" />
        <Probe id="gitea" />
      </DeletedResultsProvider>
    );
    expect(document.querySelector('[data-probe="nextcloud-family"]')).toHaveTextContent('none');
    act(() => setFamily!({ name: 'Nextcloud · Family', warnings: [], noBackup: false }));
    expect(document.querySelector('[data-probe="nextcloud-family"]')).toHaveTextContent('Nextcloud · Family');
    expect(document.querySelector('[data-probe="gitea"]')).toHaveTextContent('none');
    expect(screen.queryByText('undefined')).toBeNull();
  });
});
