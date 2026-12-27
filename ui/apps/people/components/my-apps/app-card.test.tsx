/**
 * Plan 9f Task 3: one app on My apps (web/myapps.js card(); the old
 * TestMyAppsCardJS, case for case): a bare card is its head only, VPN only
 * and No access in words, no link without an http(s) URL; hostile names,
 * values and URLs are text (Review Focus 5).
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { MyApp } from '@portcullis/api';
import { AppCard } from './app-card';
import { AXE_RULES, app, companion, entry, renderPeople, serve, shown, value } from './test-fixtures';

afterEach(() => {
  cleanup();
});

async function card(a: MyApp) {
  const r = renderPeople(<AppCard app={a} />);
  return { ...r, card: await shown(r.container, `[data-ma-app="${a.id}"]`) };
}

describe('<AppCard>', () => {
  it('bare card, VPN only, No access with no link', async () => {
    serve({});
    const bare = await card(app({ id: 'plain', name: 'Plain', url: 'https://plain.example.org' }));
    expect(bare.card.tagName).toBe('ARTICLE');
    expect(bare.card.querySelector('.ma-values, dl')).toBeNull();
    const link = within(bare.card).getByRole('link', { name: /Plain/ });
    expect(link.getAttribute('href')).toBe('https://plain.example.org');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(bare.card.textContent).not.toContain('VPN only');
    expect(bare.card.textContent).not.toContain('No web page');
    expect((await axe(bare.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    const vpn = (await card(app({ id: 'tm', name: 'Time Machine', url: '', vpn_only: true }))).card;
    expect(vpn.textContent).toContain('VPN only');
    expect(vpn.textContent).toContain('No web page');
    expect(vpn.textContent).toContain('Reachable only while you are connected to the VPN.');
    cleanup();

    const none = (await card(app({ id: 'e', name: 'E', url: '', no_access: true, entries: [entry({ key: 'k' })] })))
      .card;
    expect(none.textContent).toContain('No access');
    expect(none.textContent).toContain("You can't open this app now; your own entries stay yours to change.");
    expect(none.textContent).not.toContain('No web page');
    expect(none.querySelector('a')).toBeNull();
    expect(none.querySelector('[data-ma-entry]')).not.toBeNull();
    cleanup();

    // AI only: the AI tag and its line.
    const ai = (
      await card(
        app({ id: 'p', name: 'Paperless', url: 'https://docs.example.org', ai: { companions: [companion()] } })
      )
    ).card;
    expect(within(ai).getByText('AI')).toBeTruthy();
    expect(ai.textContent).toContain(
      'No personal settings. You can use it from your AI assistant: see Connect your AI above.'
    );
  });

  it('hostile names, values and URLs are text', async () => {
    serve({});
    const { card: c } = await card(
      app({
        id: 'wiki',
        name: 'Wiki <b>',
        url: 'javascript:alert(1)',
        values: [value({ label: 'Note <i>', value: '"><img src=x>' })],
        entries: [entry({ description: '<script>alert(1)</script>' })],
      })
    );
    expect(c.querySelector('a')).toBeNull();
    expect(c.textContent).toContain('Wiki <b>');
    expect(c.textContent).toContain('No web page');
    expect(c.textContent).toContain('Note <i>');
    expect(c.textContent).toContain('"><img src=x>');
    expect(c.textContent).toContain('<script>alert(1)</script>');
    expect(c.querySelector('img, script, i')).toBeNull();
    // The value's own bold, nothing from the name.
    expect([...c.querySelectorAll('b')].map((b) => b.textContent)).toEqual(['"><img src=x>']);
  });
});
