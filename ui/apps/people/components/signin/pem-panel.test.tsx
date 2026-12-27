import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { json, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { IMPORT_CMD, PEMPanel } from './pem-panel';
import { SESSIONS, findEl } from '../../test/person-fixtures';

const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };
const PEM = '-----BEGIN CERTIFICATE-----\nMIIBszCC\n-----END CERTIFICATE-----';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('<PEMPanel>', () => {
  it('PEM, download, nothing kept', async () => {
    mockApi({ 'GET /api/session': () => json(SESSIONS.alice) });
    const created: Blob[] = [];
    const revoked: string[] = [];
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: (b: Blob) => {
          created.push(b);
          return 'blob:x';
        },
        revokeObjectURL: (u: string) => void revoked.push(u),
      })
    );
    const clicks: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicks.push(this.download);
    });
    const { container, unmount } = renderWithSession(
      <PEMPanel res={{ serial: '7E00B1C5', not_after: '2027-12-22T00:00:00Z', certificate: PEM }} who="bob" />
    );
    const pem = await findEl<HTMLTextAreaElement>(container, '[data-msi-pem]');
    expect(pem.value).toBe(PEM);
    expect(pem.readOnly).toBe(true);
    expect(container).toHaveTextContent('bob · serial 7E00B1C5, until');
    expect(container).toHaveTextContent(IMPORT_CMD);
    await userEvent.click(container.querySelector<HTMLElement>('[data-msi-act="pem-download"]')!);
    expect(clicks).toEqual(['client.crt']);
    expect(await created[0]!.text()).toBe(PEM);
    expect(revoked).toEqual(['blob:x']);
    expect(document.querySelector('a[download]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    unmount();
    expect(document.body.innerHTML).not.toContain('MIIBszCC');
    expect(sessionStorage.length + localStorage.length).toBe(0);
  });
});
