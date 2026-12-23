import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { Bypass, InstanceView } from '@portcullis/api';
import { BypassButton, BypassDetails, resetBypassOpen, type BypassScope } from './bypass-button';
import { AXE_RULES } from '../../test/test-render';
import { fixtureInstance } from '../../test/fixtures/apps';

afterEach(() => {
  cleanup();
  resetBypassOpen();
});

function Row({ inst, scope = 'line' }: { inst: InstanceView; scope?: BypassScope }) {
  return (
    <div data-row={inst.id + '/' + scope}>
      {inst.bypass.map((b, i) => (
        <BypassButton key={i} b={b} inst={inst} scope={scope} i={i} />
      ))}
      {inst.bypass.map((b, i) => (
        <BypassDetails key={i} b={b} inst={inst} scope={scope} i={i} />
      ))}
    </div>
  );
}

const cloud: InstanceView = {
  ...fixtureInstance('nextcloud'),
  bypass: [
    {
      kind: 'open_router',
      router: 'cloud-login',
      hosts: ['cloud.example.org', 'office.example.org'],
      paths: [
        { path: '/s/', match: 'prefix' },
        { path: '/dist/', match: 'static' },
      ],
      tier: 'default',
      reason: 'Public share links <b>here</b>',
    },
    { kind: 'open_router', router: 'r', rule: 'PathPrefix(`/x`)', hosts: [], paths: [], tier: 'odd@file', reason: '' } as Bypass,
  ],
};

describe('<BypassButton>', () => {
  it('bypass button opens details below the row', async () => {
    const immich = fixtureInstance('immich');
    const { rerender } = render(<Row inst={immich} />);
    const btn = screen.getByRole('button', { name: 'Public paths: /share/… +1' });
    expect(btn).toHaveAttribute('aria-expanded', 'false');
    expect(btn).toHaveAttribute('aria-controls', 'bypass-line-immich-0');
    expect(btn).toHaveAttribute('data-bypass-kind', 'public_paths');
    expect(btn).toHaveAttribute('data-bypass-toggle');
    expect(btn.style.minHeight).toBe('var(--pc-touch)');
    expect(btn.className).toMatch(/border-warn/);
    const box = document.getElementById('bypass-line-immich-0')!;
    expect(box).toHaveAttribute('data-bypass-details');
    expect(box).toHaveAttribute('data-bypass-kind', 'public_paths');
    expect(box.hidden).toBe(true);

    await userEvent.click(btn);
    expect(btn).toHaveAttribute('aria-expanded', 'true');
    expect(box.hidden).toBe(false);
    expect(box).toHaveTextContent('Host');
    expect(box).toHaveTextContent('photos.example.org');
    expect(box).toHaveTextContent('Paths/share/…, /api/shared-link/…');
    expect(box).toHaveTextContent('TLS tierdefault — a certificate if the browser has one');
    expect(box).toHaveTextContent("Why" + "Shared albums open without signing in (the app checks the link's key and password).");
    // The admin's note, in curly quotes as the old UI drew it.
    expect(box.querySelector('[data-bypass-note]')!.textContent).toBe('“Family album links for grandparents”');

    // A poll re-renders with the same data (new objects): still open.
    rerender(<Row inst={{ ...immich, bypass: immich.bypass.map((b) => ({ ...b })) }} />);
    expect(screen.getByRole('button', { name: 'Public paths: /share/… +1' })).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById('bypass-line-immich-0')!.hidden).toBe(false);
    // Even a remount (the row left and came back).
    cleanup();
    render(<Row inst={immich} />);
    expect(document.getElementById('bypass-line-immich-0')!.hidden).toBe(false);

    // A second click closes it.
    await userEvent.click(screen.getByRole('button', { name: 'Public paths: /share/… +1' }));
    expect(document.getElementById('bypass-line-immich-0')!.hidden).toBe(true);
  });

  it('each badge has its own panel; the page scope is separate', async () => {
    render(
      <>
        <Row inst={cloud} />
        <Row inst={cloud} scope="page" />
      </>
    );
    const line = document.querySelectorAll<HTMLButtonElement>('[data-bypass-toggle^="line-"]');
    expect(line).toHaveLength(2);
    expect(line[1]).toHaveAttribute('aria-controls', 'bypass-line-nextcloud-1');
    await userEvent.click(line[0]!);
    expect(document.getElementById('bypass-line-nextcloud-0')!.hidden).toBe(false);
    expect(document.getElementById('bypass-line-nextcloud-1')!.hidden).toBe(true);
    expect(document.getElementById('bypass-page-nextcloud-0')!.hidden).toBe(true);

    const box = document.getElementById('bypass-line-nextcloud-0')!;
    expect(box).toHaveTextContent('Hostscloud.example.org, office.example.org');
    expect(box).toHaveTextContent('/s/…, /dist/… (static files)');
    expect(box).toHaveTextContent('Routercloud-login');
    // React escapes: the reason's markup is text.
    expect(box).toHaveTextContent('Public share links <b>here</b>');
    expect(box.querySelector('b')).toBeNull();
    expect(box.querySelector('[data-bypass-note]')).toBeNull();

    await userEvent.click(line[1]!);
    const rule = document.getElementById('bypass-line-nextcloud-1')!;
    expect(rule).toHaveTextContent('Hostnone yet');
    expect(rule).toHaveTextContent('Pathsrule PathPrefix(`/x`)');
    expect(rule).toHaveTextContent('TLS tierodd@file');
  });

  it('passes axe (closed and open)', async () => {
    const { container } = render(<Row inst={fixtureInstance('immich')} />);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Public paths: /share/… +1' }));
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
