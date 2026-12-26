/**
 * Plan 7d Task 3: <MailFacts> (settingsHtml's inst-facts): the mail
 * server, the relay, submission and its LAN-only refusal, the DKIM
 * rotation and the former accounts' retention, all as text.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { MailFacts } from './mail-facts';
import { AXE_RULES } from '../../../test/test-render';
import { mailProvider, mailStatus, mailView } from '../../../test/fixtures/mail-settings';

afterEach(cleanup);

const q = (sel: string) => document.querySelector<HTMLElement>(sel);
const dd = (term: string) => screen.getByText(term, { selector: 'dt' }).nextElementSibling as HTMLElement;

describe('<MailFacts>', () => {
  it('relay, submission, LAN refusal, DKIM and former facts', async () => {
    const { container } = render(
      <MailFacts v={mailView({ dkim_rotate: '4320h', former_retention: '720h' })} status={null} />
    );
    expect(dd('Mail server').textContent).toBe('mail.example.org');
    expect(dd('Mail server').querySelector('code')).toBeTruthy();
    expect(q('[data-mail-relay]')!.textContent).toBe('none (direct delivery)');
    expect(dd('Submission').textContent).toBe('from anywhere');
    expect(q('[data-mail-lan-refusal]')).toBeNull();
    expect(q('[data-mail-dkim-rotate]')!.textContent).toBe('4320h (180 days)');
    expect(q('[data-mail-former]')!.textContent).toBe('720h (30 days)');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // A relay with a user and a password; LAN-only with its refusal; hours that aren't whole days.
    const r = render(
      <MailFacts
        v={mailView({
          relay: {
            host: 'smtp.relay<x>.example',
            port: 587,
            username: 'pc-relay',
            spf_include: '',
            password_set: true,
          },
          submission_lan_only: true,
          submission_lan_only_refusal: 'rootless Podman rewrites it',
          dkim_rotate: '2160h',
          former_retention: '36h',
        })}
        status={null}
      />
    );
    expect(q('[data-mail-relay]')!.textContent).toBe('smtp.relay<x>.example:587 as pc-relay (password set)');
    expect(q('[data-mail-relay] x')).toBeNull();
    expect(dd('Submission').textContent).toBe(
      "local networks only (MAIL_SUBMISSION_LAN_ONLY) (LAN-only isn't possible here: rootless Podman rewrites it)"
    );
    const refusal = q('[data-mail-lan-refusal]')!;
    expect(refusal.tagName).toBe('SMALL');
    expect(refusal.textContent).toBe("(LAN-only isn't possible here: rootless Podman rewrites it)");
    expect(q('[data-mail-dkim-rotate]')!.textContent).toBe('2160h (90 days)');
    expect(q('[data-mail-former]')!.textContent).toBe('36h');
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // A relay without a user or a password; one day.
    render(
      <MailFacts
        v={mailView({
          relay: { host: 'smtp.relay.example', port: 25, username: '', spf_include: '', password_set: false },
          former_retention: '24h',
        })}
        status={null}
      />
    );
    expect(q('[data-mail-relay]')!.textContent).toBe('smtp.relay.example:25');
    expect(q('[data-mail-former]')!.textContent).toBe('24h (1 day)');
  });

  it('reachability next to the mail server when none is wired', () => {
    render(<MailFacts v={mailView()} status={mailStatus(null, { reachable: false })} />);
    expect(dd('Mail server')).toHaveTextContent('mail.example.org mail provider unreachable');
    cleanup();
    // Wired: the card's provider row says it, not the facts.
    render(<MailFacts v={mailView()} status={mailStatus(mailProvider(), { reachable: false })} />);
    expect(dd('Mail server').textContent).toBe('mail.example.org');
  });
});
