import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { cleanup, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { Button } from '@portcullis/ui';
import { json, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { MethodRows } from './method-rows';
import { AppsNeed } from './apps-need';
import { CertList } from './cert-list';
import { SignInHistory } from './signin-history';
import { signinView } from '../../test/signin-fixtures';
import { SESSIONS, findEl } from '../../test/person-fixtures';

const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };
const HOSTILE = '<img src=x onerror=alert(1)>';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('<MethodRows>', () => {
  it('rows, keys and panels with their hooks', async () => {
    mockApi({ 'GET /api/session': () => json(SESSIONS.alice) });
    const v = signinView();
    const { container } = renderWithSession(
      <MethodRows
        view={v}
        mode="self"
        actions={(m) => (
          <Button type="button" size="sm" data-msi-act={`act-${m.id}`}>
            Act
          </Button>
        )}
        keyActions={(m, k) => (
          <Button type="button" size="sm" data-msi-act="pk-rename" data-cred={k.id} data-method={m.id}>
            Rename
          </Button>
        )}
        authActions={(a) => (
          <Button type="button" size="sm" data-msi-act="totp-rename" data-cred={a.id}>
            Rename
          </Button>
        )}
        below={(m) => <span>panel of {m.id}</span>}
      />
    );
    await findEl(container, '.msi-methods');
    expect([...container.querySelectorAll('[data-msi-method]')].map((e) => e.getAttribute('data-msi-method'))).toEqual(
      v.methods.map((m) => m.id)
    );
    expect(container.querySelector('[data-msi-panel="totp"]')).toHaveTextContent('panel of totp');
    const key = container.querySelector('[data-msi-key="sk-1"]')!;
    expect(key.textContent).toContain('Blue key · YubiKey 5C · added');
    expect(key.querySelector('[data-cred="sk-1"][data-method="security_key"]')).not.toBeNull();
    expect(
      container.querySelector('[data-msi-auth="otp-1"] [data-msi-act="totp-rename"][data-cred="otp-1"]')
    ).not.toBeNull();
    expect(container.querySelectorAll('[data-msi-act^="act-"]')).toHaveLength(7);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // readOnlyBy: every action disabled, with the reason.
    mockApi({ 'GET /api/session': () => json(SESSIONS.bob) });
    const r = renderWithSession(
      <MethodRows
        view={v}
        mode="self"
        readOnlyBy="alice"
        actions={() => (
          <Button type="button" size="sm" data-msi-act="x">
            Act
          </Button>
        )}
      />
    );
    await findEl(r.container, '[data-msi-act="x"]');
    for (const b of r.container.querySelectorAll<HTMLButtonElement>('[data-msi-act="x"]')) {
      expect(b.matches(':disabled')).toBe(true);
      expect(b.closest('fieldset')).toHaveAttribute('title', 'Read-only while impersonating');
    }
  });

  it('labels, apps, certificates and history are text', async () => {
    const v = signinView({}, HOSTILE);
    v.methods.find((m) => m.id === 'passkey_synced')!.passkeys![0]!.model = HOSTILE;
    v.apps[0]!.name = '<i>app</i>';
    v.certificates[0]!.serial = '<b>x</b>';
    mockApi({
      'GET /api/session': () => json(SESSIONS.alice),
      'GET /api/directory/users/x/signin/history': () =>
        json({
          entries: [
            {
              time: '2026-11-10T08:14:02Z',
              kind: 'sign_in',
              methods: ['security_key'],
              app: '',
              ip: '203.0.113.7',
              browser: HOSTILE,
              by: '',
              reason: '',
              detail: '',
            },
            {
              time: '2026-11-10T08:10:00Z',
              kind: 'sign_in',
              methods: [],
              app: '',
              ip: '',
              browser: '',
              by: '',
              reason: '',
              detail: 'Setup link used',
            },
            {
              time: '2026-11-09T08:10:00Z',
              kind: 'failed',
              methods: ['password'],
              app: '',
              ip: '<i>ip</i>',
              browser: '',
              by: '',
              reason: HOSTILE,
              detail: '',
            },
            {
              time: '2026-11-09T07:10:00Z',
              kind: 'opened',
              methods: [],
              app: HOSTILE,
              ip: '',
              browser: '',
              by: '',
              reason: '',
              detail: '',
            },
            {
              time: '2026-11-08T07:10:00Z',
              kind: 'help',
              methods: [],
              app: '',
              ip: '',
              browser: '',
              by: '<b>root</b>',
              reason: '',
              detail: HOSTILE,
            },
          ],
          next: '',
          unknown: ['keycloak', '<x>'],
        }),
    });
    const { container } = renderWithSession(
      <>
        <MethodRows view={v} mode="person" />
        <CertList view={v} kind="browser" mode="person" user="<b>x</b>" onRevoke={async () => {}} />
        <AppsNeed apps={v.apps} user="bob" />
        <SignInHistory url="/api/directory/users/x/signin/history" />
      </>
    );
    await findEl(container, '[data-msi-hist]');
    expect(container.querySelector('img, i, b')).toBeNull();
    expect(container.querySelector('[data-msi-key="pk-1"]')!.textContent).toContain(`${HOSTILE} · ${HOSTILE} · added`);
    expect(container.querySelector('[data-msi-cert="<b>x</b>"]')).not.toBeNull();
    expect(container).toHaveTextContent('<i>app</i>');
    const hist = container.querySelector('[data-msi-hist]')!.textContent!;
    for (const w of [
      'Signed in · security key',
      `${HOSTILE} · 203.0.113.7`,
      'Signed in · Setup link used',
      `Sign-in failed · password: ${HOSTILE}`,
      `Opened ${HOSTILE}`,
      `Help from <b>root</b> · ${HOSTILE}`,
    ]) {
      expect(hist).toContain(w);
    }
    expect(screen.getByRole('note')).toHaveTextContent('(sign-ins and failed sign-ins, <x>)');
  });
});
