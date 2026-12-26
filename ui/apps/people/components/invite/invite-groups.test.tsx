/**
 * Plan 9a Task 4: the invite sheet's groups (web/directory.js
 * inviteRuleHtml): a ticked rule-based group shows its rule and either
 * "they match" or the required reason; the tags are words.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { InviteSheet } from './invite-sheet';
import { GROUPS } from '../../test/people-data';
import { AXE_RULES, renderPeople, serve, stubWide } from '../../test/render-people';
import type { InviteGroup } from '../../lib/invite';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(''),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const OPEN: InviteGroup = {
  name: 'not_rome',
  rule: { text: 'city is not "Rome"', expr: { op: 'is_not', field: 'city', values: ['Rome'] } },
  adds_blocked: 'Adds wait for the next directory sync.',
};

describe('<InviteGroups>', () => {
  it('a ticked rule group shows its rule and the reason', async () => {
    const api = serve('alice');
    renderPeople(<InviteSheet groups={[...(GROUPS as InviteGroup[]), OPEN]} passwordOn onClose={() => {}} />);
    const dlg = await screen.findByRole('dialog', { name: 'Invite someone' });
    const nc = dlg.querySelector('input[value="users_nextcloud-family"]') as HTMLInputElement;
    expect(nc).toHaveAttribute('data-on', 'inv-group');
    expect(nc).toHaveAttribute('data-rule', '1');
    expect(dlg.querySelector('input[value="mail_users"]')).not.toHaveAttribute('data-rule');
    // Tags are words; the administrator group says how it is onboarded.
    expect(nc.closest('label')).toHaveTextContent(/^users_nextcloud-family\s*rule-based$/);
    const adm = dlg.querySelector('input[value="lldap_admin"]') as HTMLInputElement;
    expect(adm.closest('label')).toHaveTextContent(/^lldap_admin\s*admin$/);
    expect(document.getElementById(adm.getAttribute('aria-describedby')!)).toHaveTextContent(
      'Administrator group: the person is onboarded from the server (./portcullis invite), not with a link.'
    );
    // A built-in group other than lldap_admin isn't offered (none here but lldap_admin is built in).
    expect(dlg.querySelectorAll('.pd-inv-rule')).toHaveLength(0);

    await userEvent.click(nc);
    const rule = dlg.querySelector('.pd-inv-rule[data-rg="users_nextcloud-family"]') as HTMLElement;
    expect(rule).toHaveTextContent('users_nextcloud-family city is "Milan" or team has "family"');
    expect(rule.querySelector('code.pd-rule-text')).toHaveTextContent('city is "Milan" or team has "family"');
    expect(rule).toHaveTextContent(
      'They won’t match the rule (a new account has no details yet), so they are added by hand.'
    );
    const reason = within(rule).getByLabelText(/Reason/);
    expect(reason).toHaveAttribute('data-reason-for', 'users_nextcloud-family');
    expect(reason).toHaveAttribute('maxlength', '500');

    await userEvent.click(dlg.querySelector('input[value="not_rome"]') as HTMLInputElement);
    const open = dlg.querySelector('.pd-inv-rule[data-rg="not_rome"]') as HTMLElement;
    expect(open).toHaveTextContent('they match the rule: nothing else needed.');
    expect(open.querySelector('[data-reason-for]')).toBeNull();
    expect(open).toHaveTextContent('Adds wait for the next directory sync.');
    expect((await axe(dlg, AXE_RULES)).violations).toEqual([]);

    // Create without a reason: said on the reason input, nothing sent.
    await userEvent.type(dlg.querySelector('#nu-username') as HTMLInputElement, 'zoe');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Create and invite' }));
    expect(await within(rule).findByRole('alert')).toHaveTextContent(
      "users_nextcloud-family is rule-based and zoe won't match its rule: adding them by hand needs a reason"
    );
    expect(api.writes()).toEqual([]);

    // Unticking hides the box.
    await userEvent.click(nc);
    expect(dlg.querySelector('.pd-inv-rule[data-rg="users_nextcloud-family"]')).toBeNull();
  });
});
