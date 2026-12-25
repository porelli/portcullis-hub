/**
 * Plan 7b Task 6: <ReplaceTokenSheet> (was index.html's data-token-row
 * form), opened from a domain's ⋯ Replace token… (data-domain-token): the
 * domain's provider first, the credentials emptied before the POST to the
 * token route, a refusal kept inline.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { DomainsCard } from './domains-card';
import { ReplaceTokenSheet } from './replace-token-sheet';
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
});

const S1 = 'pk1_n3w-key-value';
const S2 = 'sk1_n3w-secret-value';

describe('<ReplaceTokenSheet>', () => {
  it('replace posts to the token route and clears', async () => {
    let answer!: (r: Response) => void;
    const atSend: string[][] = [];
    const sent = serveNetwork({
      'POST /api/domains/photos.family.net/token': () => {
        atSend.push(credInputs().map((i) => i.value));
        return new Promise<Response>((r) => (answer = r));
      },
    });
    const { client, baseElement } = renderNetwork(<DomainsCard />);
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for photos.family.net' }));
    const item = await screen.findByRole('menuitem', { name: /Replace token…/ });
    expect(item.getAttribute('data-domain-token')).toBe('photos.family.net');
    await userEvent.click(item);
    const sheet = await screen.findByRole('dialog', { name: 'Replace the DNS provider token' });
    expect(sheet.textContent).toContain('photos.family.net');
    expect(sheet.textContent).toContain('For photos.family.net. The old token keeps working until the new one is saved.');
    const form = sheet.querySelector('form[data-token-row="photos.family.net"]')!;
    expect(form).not.toBeNull();
    // Final review I1: the form opts out of the password store too.
    expect(form.getAttribute('autocomplete')).toBe('off');
    expect(form.getAttribute('data-lpignore')).toBe('true');
    expect(form.getAttribute('data-form-type')).toBe('other');
    const sel = within(sheet).getByLabelText('DNS provider') as HTMLSelectElement;
    // The domain's provider first, and chosen.
    expect(sel.options[0]!.value).toBe('porkbun');
    expect(sel.value).toBe('porkbun');
    expect(sel.options).toHaveLength(6);
    await waitFor(() => expect(credInputs().map((i) => i.dataset.cred)).toEqual(['api_key', 'secret_api_key']));
    await waitFor(() => expect(document.activeElement).toBe(credInputs()[0]));
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);

    await userEvent.type(credInputs()[0]!, S1);
    await userEvent.type(credInputs()[1]!, S2);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Replace token' }));
    await waitFor(() => expect(writes(sent)).toHaveLength(1));
    // Empty when the request went out, and after.
    expect(atSend).toEqual([['', '']]);
    expect(credInputs().map((i) => i.value)).toEqual(['', '']);
    expect(writes(sent)[0]).toMatchObject({
      path: '/api/domains/photos.family.net/token',
      body: { provider: 'porkbun', credentials: { api_key: S1, secret_api_key: S2 } },
    });
    await act(async () => {
      answer(json({ name: 'photos.family.net' }, 202));
    });
    await screen.findByText('Token replaced for photos.family.net.');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Replace the DNS provider token' })).toBeNull());
    expect(document.querySelector('[data-token-row]')).toBeNull();
    expect(cacheText(client)).not.toContain(S1);
    expect(document.body.innerHTML).not.toContain(S2);
  });

  it('a refusal stays in the sheet with the fields empty', async () => {
    const sent = serveNetwork({
      'POST /api/domains/team-b.example.org/token': () => json({ error: 'token rejected by cloudflare' }, 409),
    });
    const onClose = vi.fn();
    const { client } = renderNetwork(<ReplaceTokenSheet name="team-b.example.org" current="cloudflare" onClose={onClose} />);
    const sheet = await screen.findByRole('dialog', { name: 'Replace the DNS provider token' });
    await waitFor(() => expect(credInputs()).toHaveLength(1));
    await userEvent.type(credInputs()[0]!, S1);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Replace token' }));
    expect((await within(sheet).findByRole('alert')).textContent).toBe('token rejected by cloudflare');
    expect(writes(sent)).toHaveLength(1);
    expect(credInputs()[0]!.value).toBe('');
    expect(document.activeElement).toBe(credInputs()[0]);
    expect(onClose).not.toHaveBeenCalled();
    expect(cacheText(client)).not.toContain(S1);
    // A missing required field sends nothing.
    await userEvent.click(within(sheet).getByRole('button', { name: 'Replace token' }));
    expect((await within(sheet).findByRole('alert')).textContent).toBe('API token (Zone › DNS › Edit) is required.');
    expect(writes(sent)).toHaveLength(1);
  });

  it('a provider the API does not list: the first, said inline', async () => {
    serveNetwork();
    renderNetwork(<ReplaceTokenSheet name="team-b.example.org" current="gandi" onClose={() => {}} />);
    const sheet = await screen.findByRole('dialog', { name: 'Replace the DNS provider token' });
    await waitFor(() => expect(credInputs()).toHaveLength(1));
    const sel = within(sheet).getByLabelText('DNS provider') as HTMLSelectElement;
    expect(sel.value).toBe('cloudflare');
    expect(sheet.textContent).toContain('No DNS provider gandi: pick one.');
    // Picking one says nothing more.
    await userEvent.selectOptions(sel, 'porkbun');
    expect(sheet.textContent).not.toContain('No DNS provider gandi');
  });

  it('Escape empties the credentials', async () => {
    serveNetwork();
    const onClose = vi.fn();
    renderNetwork(<ReplaceTokenSheet name="team-b.example.org" current="cloudflare" onClose={onClose} />);
    await screen.findByRole('dialog', { name: 'Replace the DNS provider token' });
    await waitFor(() => expect(credInputs()).toHaveLength(1));
    await userEvent.type(credInputs()[0]!, S1);
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(credInputs()[0]!.value).toBe('');
  });

  it('impersonation disables Replace token', async () => {
    const sent = serveNetwork({}, { impersonating: true });
    renderNetwork(<ReplaceTokenSheet name="team-b.example.org" current="cloudflare" onClose={() => {}} />);
    const sheet = await screen.findByRole('dialog', { name: 'Replace the DNS provider token' });
    await waitFor(() => expect(credInputs()).toHaveLength(1));
    const btn = within(sheet).getByRole('button', { name: 'Replace token' });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('title', READ_ONLY_REASON);
    await userEvent.type(credInputs()[0]!, S1);
    fireEvent.submit(sheet.querySelector('form')!);
    expect(writes(sent)).toEqual([]);
  });
});
