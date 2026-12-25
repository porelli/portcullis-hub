/**
 * Plan 7b Task 6: <AddDomainSheet> (was index.html's #domain-add-form):
 * the credential fields follow the provider from the API; the submit
 * empties every credential input before the request and nothing typed
 * reaches the cache, storage, the URL or the DOM (Review Focus 1); a
 * missing required field sends nothing.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { AddDomainSheet, type AddInit } from './add-domain-sheet';
import { cacheText, credInputs, renderNetwork, serveNetwork, writes } from './test-helpers';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/settings',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

const S1 = 'pk1_s3cr3t-key-value';
const S2 = 'sk1_s3cr3t-secret-value';

function deferred() {
  let resolve!: (r: Response) => void;
  const p = new Promise<Response>((r) => (resolve = r));
  return { p, resolve };
}

async function openSheet(init?: AddInit, onClose = vi.fn()) {
  const r = renderNetwork(<AddDomainSheet init={init} onClose={onClose} />);
  const sheet = await screen.findByRole('dialog', { name: 'Add a domain' });
  await waitFor(() => expect(credInputs().length).toBeGreaterThan(0));
  return { ...r, sheet, onClose };
}

const select = (sheet: HTMLElement) => within(sheet).getByLabelText('DNS provider') as HTMLSelectElement;

describe('<AddDomainSheet>', () => {
  it('fields follow the provider from the API', async () => {
    serveNetwork();
    const { sheet, baseElement } = await openSheet();
    expect(sheet.textContent).toContain('Settings → Network → Domains');
    const form = sheet.querySelector('form#domain-add-form')!;
    expect(form).not.toBeNull();
    // Final review I1: the form opts out of the password store too.
    expect(form.getAttribute('autocomplete')).toBe('off');
    expect(form.hasAttribute('data-1p-ignore')).toBe(true);
    expect(form.getAttribute('data-lpignore')).toBe('true');
    expect(form.hasAttribute('data-bwignore')).toBe(true);
    expect(form.getAttribute('data-form-type')).toBe('other');
    const name = form.querySelector<HTMLInputElement>('input#domain-name')!;
    expect(within(sheet).getByLabelText('Domain or subdomain')).toBe(name);
    expect(sheet.textContent).toContain('For example team-b.example.org or team-a.example.org.');
    const creds = form.querySelector('#domain-creds')!;
    expect([...select(sheet).options].map((o) => [o.value, o.textContent])).toEqual([
      ['cloudflare', 'Cloudflare'],
      ['porkbun', 'Porkbun'],
      ['route53', 'Amazon Route 53'],
      ['digitalocean', 'DigitalOcean'],
      ['hetzner', 'Hetzner DNS (legacy)'],
      ['hetzner-cloud', 'Hetzner Cloud'],
    ]);
    expect(select(sheet).value).toBe('cloudflare');
    expect(credInputs().map((i) => i.dataset.cred)).toEqual(['api_token']);
    expect(within(sheet).getByLabelText('API token (Zone › DNS › Edit)')).toBe(credInputs()[0]);

    await userEvent.selectOptions(select(sheet), 'porkbun');
    const inputs = [...creds.querySelectorAll<HTMLInputElement>('input[data-cred]')];
    expect(inputs.map((i) => i.dataset.cred)).toEqual(['api_key', 'secret_api_key']);
    for (const i of inputs) {
      expect(i.type).toBe('password');
      expect(i.autocomplete).toBe('off');
      expect(i.getAttribute('data-lpignore')).toBe('true');
      expect(i.getAttribute('spellcheck')).toBe('false');
      expect(i.required).toBe(true);
      expect(i.placeholder).toBe('required');
    }
    expect(creds.textContent).toContain(
      "Write-only: it goes to core's domains service (encrypted at rest), is cleared from this form at once and never shown again."
    );
    // A new provider resets the draft to its own fields.
    await userEvent.type(inputs[0]!, S1);
    await userEvent.selectOptions(select(sheet), 'route53');
    const r53 = credInputs();
    expect(r53.map((i) => [i.dataset.cred, i.placeholder, i.required])).toEqual([
      ['access_key_id', 'required', true],
      ['secret_access_key', 'required', true],
      ['hosted_zone_id', 'optional', false],
    ]);
    await userEvent.selectOptions(select(sheet), 'porkbun');
    expect(credInputs().map((i) => i.value)).toEqual(['', '']);
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
  });

  it('submit clears the credentials before sending and never caches them', async () => {
    const answers = [deferred(), deferred()];
    let n = 0;
    // What every credential input holds when the request goes out.
    const atSend: string[][] = [];
    const sent = serveNetwork({
      'POST /api/domains': () => {
        atSend.push(credInputs().map((i) => i.value));
        return answers[n++]!.p;
      },
    });
    const { sheet, client, onClose } = await openSheet();
    await userEvent.type(within(sheet).getByLabelText('Domain or subdomain'), 'team-c.example.org');
    await userEvent.selectOptions(select(sheet), 'porkbun');
    const [k, s] = credInputs();
    await userEvent.type(k!, S1);
    await userEvent.type(s!, S2);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Add domain' }));
    // Emptied before the answer.
    await waitFor(() => expect(writes(sent)).toHaveLength(1));
    expect(atSend).toEqual([['', '']]);
    expect(credInputs().map((i) => i.value)).toEqual(['', '']);
    expect(writes(sent)[0]!.body).toEqual({
      name: 'team-c.example.org',
      provider: 'porkbun',
      credentials: { api_key: S1, secret_api_key: S2 },
    });
    await act(async () => {
      answers[0]!.resolve(json({ error: 'token rejected by cloudflare' }, 400));
    });
    // The refusal keeps the sheet: name and provider kept, credentials empty, the first focused.
    const alert = await within(sheet).findByRole('alert');
    expect(alert.textContent).toBe('token rejected by cloudflare');
    expect(screen.getByRole('dialog', { name: 'Add a domain' })).toBe(sheet);
    expect((within(sheet).getByLabelText('Domain or subdomain') as HTMLInputElement).value).toBe('team-c.example.org');
    expect(select(sheet).value).toBe('porkbun');
    expect(credInputs().map((i) => i.value)).toEqual(['', '']);
    expect(document.activeElement).toBe(credInputs()[0]);
    expect(onClose).not.toHaveBeenCalled();
    // Nothing typed anywhere.
    for (const where of [
      cacheText(client),
      JSON.stringify({ ...localStorage }),
      JSON.stringify({ ...sessionStorage }),
      location.href,
      document.body.innerHTML,
    ]) {
      expect(where).not.toContain(S1);
      expect(where).not.toContain(S2);
    }
    expect(client.getMutationCache().getAll()).toHaveLength(0);

    // pagehide empties them.
    await userEvent.type(credInputs()[0]!, S1);
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(credInputs()[0]!.value).toBe('');
    // A second try that succeeds closes, toasts and refreshes.
    await userEvent.type(credInputs()[0]!, S1);
    await userEvent.type(credInputs()[1]!, S2);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Add domain' }));
    await waitFor(() => expect(writes(sent)).toHaveLength(2));
    expect(atSend).toEqual([
      ['', ''],
      ['', ''],
    ]);
    expect(credInputs().map((i) => i.value)).toEqual(['', '']);
    await act(async () => {
      answers[1]!.resolve(json({ name: 'team-c.example.org' }, 202));
    });
    await screen.findByText('Adding team-c.example.org: its records and website certificate (HTTPS) are being set up.');
    expect(onClose).toHaveBeenCalled();
    // invalidateNetwork: the ['domains'] reads (here the providers) again.
    await waitFor(() => expect(sent.filter((x) => x.path === '/api/domains/providers').length).toBeGreaterThan(1));
    expect(document.body.innerHTML).not.toContain(S1);
  });

  it('cancel empties the credentials', async () => {
    serveNetwork();
    const { sheet, onClose } = await openSheet();
    await userEvent.type(credInputs()[0]!, S1);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
    expect(credInputs().map((i) => i.value)).toEqual(['']);
  });

  it('Escape and the × close empty the credentials', async () => {
    serveNetwork();
    const { sheet, onClose } = await openSheet();
    await userEvent.type(credInputs()[0]!, S1);
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(credInputs().map((i) => i.value)).toEqual(['']);
    await userEvent.type(credInputs()[0]!, S2);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(credInputs().map((i) => i.value)).toEqual(['']);
    expect(document.body.innerHTML).not.toContain(S1);
    expect(document.body.innerHTML).not.toContain(S2);
  });

  it('missing required field sends nothing', async () => {
    const sent = serveNetwork({ 'POST /api/domains': () => json({}, 202) });
    const { sheet } = await openSheet();
    await userEvent.type(within(sheet).getByLabelText('Domain or subdomain'), 'team-c.example.org');
    await userEvent.selectOptions(select(sheet), 'porkbun');
    await userEvent.type(credInputs()[0]!, S1);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Add domain' }));
    const alert = await within(sheet).findByRole('alert');
    expect(alert.textContent).toBe('Secret API key is required.');
    expect(writes(sent)).toEqual([]);
    // Nothing was sent, so nothing was cleared.
    expect(credInputs()[0]!.value).toBe(S1);
    // An empty name is refused too.
    await userEvent.clear(within(sheet).getByLabelText('Domain or subdomain'));
    await userEvent.type(credInputs()[1]!, S2);
    fireEvent.submit(sheet.querySelector('form')!);
    expect((await within(sheet).findByRole('alert')).textContent).toBe('Domain or subdomain is required.');
    expect(writes(sent)).toEqual([]);
  });

  it('a deep link fills the domain and provider, then focuses the first field', async () => {
    serveNetwork();
    const { sheet } = await openSheet({ name: 'team-c.example.org', provider: 'hetzner', fromLink: true });
    expect(sheet.textContent).toContain(
      "Opened from your AI assistant's link: the domain and provider are filled in. Type the token here; it never goes through the assistant."
    );
    expect((within(sheet).getByLabelText('Domain or subdomain') as HTMLInputElement).value).toBe('team-c.example.org');
    expect(select(sheet).value).toBe('hetzner');
    await waitFor(() => expect(document.activeElement).toBe(credInputs()[0]));
    cleanup();

    serveNetwork();
    const r = await openSheet({ name: 'team-c.example.org', provider: 'bogus', fromLink: true });
    expect(select(r.sheet).value).toBe('cloudflare');
    expect(r.sheet.textContent).toContain('No DNS provider bogus: pick one.');
  });

  it('impersonation disables Add domain', async () => {
    const sent = serveNetwork({}, { impersonating: true });
    const { sheet } = await openSheet();
    const add = within(sheet).getByRole('button', { name: 'Add domain' });
    expect(add).toBeDisabled();
    expect(add).toHaveAttribute('title', READ_ONLY_REASON);
    await userEvent.type(within(sheet).getByLabelText('Domain or subdomain'), 'x.example.org');
    await userEvent.type(credInputs()[0]!, S1);
    fireEvent.submit(sheet.querySelector('form')!);
    expect(writes(sent)).toEqual([]);
  });
});
