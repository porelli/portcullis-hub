/**
 * Plan 7d Task 5: Settings → Mail's everyday card (spam filter, sending
 * limits, mailbox sizes; the old settingsHtml's data-mail-settings form and
 * readSettings / settings-save): the fields with their hooks and bounds,
 * values the Hub would refuse caught at the field (Review Focus 3), the
 * save body, and refusals at their field or in data-mail-result.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { MailSettingsView } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { MailSettingsCard, QUOTA_HINT } from './mail-settings-card';
import { AXE_RULES, stubWide, type Sent } from '../../../test/test-render';
import { renderPage, servePage } from '../../../test/instance-render';
import { mailPanelView } from '../../../test/fixtures/mail-settings';
import { countsInvalidated, seedCounts } from '../../../test/signin-cards';
import { IMPERSONATING, json, makeSession, type Route } from '../../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/settings',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

const PUT = 'PUT /api/mail/settings';

function serve(routes: Record<string, Route> = {}, impersonating = false): Sent[] {
  return servePage({
    session: makeSession(impersonating ? { impersonation: IMPERSONATING } : {}),
    routes: {
      'GET /api/nav-counts': () => json({}),
      'GET /api/mail/settings': () => json({}),
      [PUT]: () => json(mailPanelView()),
      ...routes,
    },
  });
}

function mount(v: MailSettingsView = mailPanelView()) {
  return renderPage(<MailSettingsCard v={v} />);
}

const card = () => screen.findByRole('region', { name: 'Spam filter, sending limits, mailbox sizes' });
const q = <T extends HTMLElement = HTMLElement>(c: HTMLElement, s: string) => c.querySelector<T>(s)!;
const save = (c: HTMLElement) => q<HTMLButtonElement>(c, '[data-mail-act="settings-save"]');
const writes = (sent: Sent[]) => sent.filter((s) => s.method !== 'GET');
const rows = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>('[data-mail-quotas] [data-row]'));
/** The message under a field (its aria-errormessage). */
const errOf = (el: HTMLElement) => {
  const id = el.getAttribute('aria-errormessage');
  return id ? document.getElementById(id) : null;
};

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('<MailSettingsCard>', () => {
  it('fields with their hooks and bounds', async () => {
    serve();
    const { container } = mount();
    const c = await card();
    expect(c).toHaveAttribute('id', 'mail-settings');
    expect(c).toHaveAttribute('data-mail-settings');

    const primary = q<HTMLSelectElement>(c, '#mail-primary');
    expect(primary).toHaveAttribute('data-mail-primary');
    expect(primary).toHaveValue('example.org');
    // Only the domains whose mail is on (team-b is draining).
    expect(Array.from(primary.options).map((o) => o.value)).toEqual(['example.org']);
    expect(within(c).getByRole('combobox', { name: 'Primary domain' })).toBe(primary);
    expect(c).toHaveTextContent('Every login and first address.');

    const junk = within(c).getByRole('spinbutton', { name: 'Junk at' });
    expect(junk).toHaveAttribute('id', 'mail-junk');
    expect(junk).toHaveAttribute('data-mail-junk');
    expect(junk).toHaveValue(5);
    expect(junk).toHaveAttribute('min', '1');
    expect(junk).toHaveAttribute('max', '100');
    const reject = within(c).getByRole('spinbutton', { name: 'Reject at' });
    expect(reject).toHaveAttribute('id', 'mail-reject');
    expect(reject).toHaveAttribute('data-mail-reject');
    expect(reject).toHaveValue(15);
    expect(c).toHaveTextContent('Lower is stricter.');

    const bl = (k: string) => q<HTMLInputElement>(c, `[data-mail-dnsbl="${k}"]`);
    expect(bl('spamhaus')).toBeChecked();
    expect(bl('spamcop')).not.toBeChecked();
    expect(bl('barracuda')).toBeChecked();
    expect(within(c).getByRole('checkbox', { name: 'spamcop' })).toBe(bl('spamcop'));

    const allow = within(c).getByRole('textbox', { name: 'Always accept' });
    expect(allow).toHaveAttribute('id', 'mail-allow');
    expect(allow).toHaveAttribute('data-mail-allow');
    expect(allow).toHaveValue('a.example');
    const block = within(c).getByRole('textbox', { name: 'Always refuse' });
    expect(block).toHaveAttribute('id', 'mail-block');
    expect(block).toHaveAttribute('data-mail-block');
    expect(within(c).getAllByText('Domains or addresses, one per line.')).toHaveLength(2);

    const rph = within(c).getByRole('spinbutton', { name: 'Recipients per hour' });
    expect(rph).toHaveAttribute('id', 'mail-rph');
    expect(rph).toHaveAttribute('data-mail-rph');
    expect(rph).toHaveValue(300);
    expect(rph).toHaveAttribute('max', '100000');
    const rpd = within(c).getByRole('spinbutton', { name: 'Recipients per day' });
    expect(rpd).toHaveAttribute('id', 'mail-rpd');
    expect(rpd).toHaveAttribute('data-mail-rpd');
    expect(rpd).toHaveValue(1000);
    expect(c).toHaveTextContent('Per person.');

    expect(q(c, '#mail-quotas')).toHaveAttribute('data-mail-quotas');
    expect(c).toHaveTextContent(QUOTA_HINT(10));
    expect(QUOTA_HINT(10)).toBe('When a person is in several groups, the largest size wins. Default 10 GiB.');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    // The default shown is quota_default_bytes'.
    cleanup();
    serve();
    mount(mailPanelView({ quota_default_bytes: 25 * 1024 ** 3 }));
    expect(await card()).toHaveTextContent(QUOTA_HINT(25));
    expect(save(await card())).toBeDisabled();
  });

  it('bounds caught at the field keep Save off', async () => {
    const sent = serve();
    const { container } = mount();
    const c = await card();
    const set = async (el: HTMLElement, v: string) => {
      await userEvent.clear(el);
      if (v) await userEvent.type(el, v);
    };
    const expectErr = (el: HTMLElement, text: string) => {
      expect(el).toHaveAttribute('aria-invalid', 'true');
      const e = errOf(el)!;
      expect(e).toHaveAttribute('role', 'alert');
      expect(e).toHaveTextContent(text);
      expect(save(c)).toBeDisabled();
    };
    const ok = (el: HTMLElement) => {
      expect(el).not.toHaveAttribute('aria-invalid');
      expect(errOf(el)).toBeNull();
    };

    const junk = q(c, '#mail-junk');
    const reject = q(c, '#mail-reject');
    await set(junk, '5');
    await set(reject, '4');
    expectErr(reject, 'Reject must be above Junk.');
    await set(reject, '15');
    ok(reject);

    const rph = q(c, '#mail-rph');
    await set(rph, '0');
    expectErr(rph, '1 to 100000');
    await set(rph, '100001');
    expectErr(rph, '1 to 100000');
    await set(rph, '300');
    ok(rph);
    const rpd = q(c, '#mail-rpd');
    await set(rpd, '0');
    expectErr(rpd, '1 to 100000');
    await set(rpd, '1000');

    // A quota row of 0 or 1025 GiB.
    const gib = within(rows(c)[0]!).getByRole('spinbutton', { name: 'Size in GiB' });
    await set(gib, '0');
    expectErr(gib, '1 to 1024 GiB.');
    await set(gib, '1025');
    expectErr(gib, '1 to 1024 GiB.');
    await set(gib, '20');
    ok(gib);

    // An empty group, then a duplicate one.
    const group = q(rows(c)[1]!, '[data-mail-quota-group]');
    await set(group, '');
    expectErr(group, 'A group name is needed.');
    await set(group, 'team_b');
    expectErr(group, 'team_b is listed twice.');
    await set(group, 'family');
    ok(group);
    expect(save(c)).toBeDisabled(); // back to no changes
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    expect(writes(sent)).toEqual([]);
  });

  it('101 rows keep Save off', async () => {
    serve();
    const quotas = Array.from({ length: 101 }, (_, i) => ({ id: 'q-' + (i + 1), group: 'g' + i, bytes: 1024 ** 3 }));
    mount(mailPanelView({ quotas }));
    const c = await card();
    // A change elsewhere, so only the count keeps Save off.
    await userEvent.click(q(c, '[data-mail-dnsbl="spamcop"]'));
    expect(c).toHaveTextContent('At most 100 groups.');
    expect(within(c).getByRole('button', { name: 'Add a group' })).toBeDisabled();
    expect(save(c)).toBeDisabled();
  });

  it('save sends the old body plus ids; a field refusal lands on its row', async () => {
    let answer: () => Response = () =>
      json({ error: 'no group "family"', field: 'quotas.record.q-2.group', code: 'unknown' }, 400);
    const sent = serve({ [PUT]: () => answer() });
    const { client } = mount();
    seedCounts(client);
    const c = await card();
    await userEvent.click(q(c, '[data-mail-dnsbl="spamcop"]'));
    await userEvent.click(within(c).getByRole('button', { name: 'Add a group' }));
    const fresh = rows(c).at(-1)!;
    await userEvent.type(q(fresh, '[data-mail-quota-group]'), 'kids');
    await userEvent.type(within(fresh).getByRole('spinbutton', { name: 'Size in GiB' }), '2');
    expect(q(c, '[data-card-changes]')).toHaveTextContent('2 changes');
    await userEvent.click(save(c));
    const GiB = 1024 ** 3;
    await waitFor(() =>
      expect(writes(sent)).toEqual([
        {
          method: 'PUT',
          path: '/api/mail/settings',
          query: '',
          body: {
            primary_domain: 'example.org',
            spam: {
              reject_score: 15,
              junk_score: 5,
              dnsbl: { spamhaus: true, spamcop: true, barracuda: true },
              allow: ['a.example'],
              block: [],
            },
            limits: { recipients_per_hour: 300, recipients_per_day: 1000 },
            quotas: [
              { id: 'q-1', group: 'team_b', bytes: 20 * GiB },
              { id: 'q-2', group: 'family', bytes: 5 * GiB },
              { group: 'kids', bytes: 2 * GiB },
            ],
            quota_default_bytes: 10 * GiB,
          },
        },
      ])
    );
    // The refusal lands under row 2's group, not in the result area.
    const g2 = q(rows(c)[1]!, '[data-mail-quota-group]');
    await waitFor(() => expect(g2).toHaveAttribute('aria-invalid', 'true'));
    expect(errOf(g2)).toHaveTextContent('no group "family"');
    expect(q(c, '[data-mail-result]')).not.toHaveTextContent('no group');
    await waitFor(() => expect(countsInvalidated(client)).toBe(true));

    // A refusal naming the Hub's predicted id for the new row: the result area.
    answer = () => json({ error: 'no group "kids"', field: 'quotas.record.q-3.group', code: 'unknown' }, 400);
    await userEvent.click(save(c));
    await waitFor(() => expect(q(c, '[data-mail-result]')).toHaveTextContent('no group "kids"'));
    expect(within(q(c, '[data-mail-result]')).getByRole('alert')).toBeTruthy();

    // A field refusal on a top-level field lands at it.
    answer = () =>
      json(
        { error: 'the primary domain must be the main domain or an assignable added domain', field: 'primary_domain' },
        400
      );
    await userEvent.click(save(c));
    const primary = q(c, '#mail-primary');
    await waitFor(() => expect(primary).toHaveAttribute('aria-invalid', 'true'));
    expect(errOf(primary)).toHaveTextContent('the primary domain must be');

    // Saved: the toast, the success line, the card clean.
    answer = () =>
      json(
        mailPanelView({ spam: { ...mailPanelView().spam, dnsbl: { spamhaus: true, spamcop: true, barracuda: true } } })
      );
    seedCounts(client);
    await userEvent.click(save(c));
    expect(await screen.findAllByText('Mail settings saved.')).not.toHaveLength(0);
    expect(q(c, '[data-mail-result]')).toHaveTextContent('Mail settings saved.');
    await waitFor(() => expect(countsInvalidated(client)).toBe(true));
    expect(writes(sent)).toHaveLength(4);
    // No proof in any everyday save.
    for (const w of writes(sent)) expect(Object.keys(w.body as object)).not.toContain('code');
  });

  it('impersonating: Save and Discard are read-only', async () => {
    const sent = serve({}, true);
    mount();
    const c = await card();
    await waitFor(() => expect(c).toHaveTextContent(READ_ONLY_REASON));
    expect(save(c)).toBeDisabled();
    expect(within(c).getByRole('button', { name: 'Discard' })).toBeDisabled();
    expect(within(c).getByRole('button', { name: 'Add a group' })).toBeDisabled();
    expect(writes(sent)).toEqual([]);
  });
});
