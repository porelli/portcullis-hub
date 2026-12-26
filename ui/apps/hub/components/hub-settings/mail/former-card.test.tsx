/**
 * Plan 7d Task 6: Settings → Mail's "Former accounts" card (the old
 * formerHtml; TestWebMailSensitiveAndFormer): read-only rows as text
 * (Review Focus 4) with the export hint.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { MailStatusView } from '@portcullis/api';
import { FormerCard } from './former-card';
import { AXE_RULES } from '../../../test/test-render';
import { json, makeSession, mockApi, renderWithSession } from '../../../../../packages/ui/test/session-fixture';
import { mailStatus } from '../../../test/fixtures/mail-settings';

const withFormer = (former: { id: string; username: string; since: string }[]): MailStatusView =>
  mailStatus(null, { status: { former } as unknown as MailStatusView['status'] });

beforeEach(() => {
  mockApi({ 'GET /api/session': () => json(makeSession()) });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const card = () => screen.findByRole('region', { name: 'Former accounts' });

describe('<FormerCard>', () => {
  it('former accounts as text with the export hint', async () => {
    const { container } = renderWithSession(
      <FormerCard
        status={withFormer([
          { id: 'f1', username: 'bob<x>', since: '2026-11-01T00:00:00Z' },
          { id: 'f2', username: 'gina', since: '2026-12-19T10:00:00Z' },
        ])}
        retention="720h"
      />
    );
    const c = await card();
    expect(c).toHaveAttribute('id', 'mail-former');
    expect(c).toHaveTextContent(
      "People who left mail_users. Export one on the server with ./portcullis mail export <id> before it's deleted."
    );
    const list = c.querySelector<HTMLElement>('[data-mail-former-list]')!;
    const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-mail-former-row]'));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('bob<x>id f1 · since 1 Nov 2026 · deleted after 1 Dec 2026');
    expect(rows[0]!.querySelector('x')).toBeNull();
    expect(rows[1]).toHaveTextContent('gina');
    expect(rows[1]).toHaveTextContent('id f2 · since 19 Dec 2026 · deleted after 18 Jan 2027');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    renderWithSession(<FormerCard status={withFormer([])} retention="720h" />);
    expect((await card()).querySelector('[data-mail-former-list]')).toHaveTextContent('No former accounts.');
    cleanup();

    // An unreadable status reads the same.
    const r = renderWithSession(<FormerCard status={null} retention="720h" />);
    expect((await card()).querySelector('[data-mail-former-list]')).toHaveTextContent('No former accounts.');
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);
  });

  it('an unreadable retention leaves the deletion date out', async () => {
    renderWithSession(
      <FormerCard status={withFormer([{ id: 'f1', username: 'a', since: '2026-11-01T00:00:00Z' }])} retention="??" />
    );
    const row = (await card()).querySelector('[data-mail-former-row]')!;
    expect(row).toHaveTextContent('id f1 · since 1 Nov 2026');
    expect(row).not.toHaveTextContent('deleted after');
  });
});
