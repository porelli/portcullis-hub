import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

// Replaces TestDNSPanelAsset: a source scan of the Network settings code
// (the components under hub-settings/network/ and lib/hub-settings/network/).
// Test files are skipped; their support files (fixtures, helpers) are scanned too.

const HUB = join(__dirname, '..');
const UI = join(__dirname, '../../..');
const NETWORK_DIRS = ['components/hub-settings/network', 'lib/hub-settings/network'];
const PEOPLE_DIR = 'apps/people';

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

function read(rel: string): string {
  return readFileSync(join(HUB, rel), 'utf8');
}

const BANNED = [
  'localStorage',
  'sessionStorage',
  'console.log',
  'eval(',
  'innerHTML',
  'dangerouslySetInnerHTML',
];

function bannedIn(text: string): string[] {
  return BANNED.filter((b) => text.includes(b));
}

describe('network safety', () => {
  it('no markup, storage or cached credentials; DNS routes; never disables signing; hub only', () => {
    // 1. Scan: no banned markup or storage.
    expect(bannedIn('el.innerHTML = x; localStorage.x = 1')).toEqual(['localStorage', 'innerHTML']);
    const files = NETWORK_DIRS.flatMap((d) => sources(join(HUB, d)));
    expect(files.length).toBeGreaterThan(5);
    const found: string[] = [];
    for (const f of files) {
      for (const b of bannedIn(readFileSync(f, 'utf8'))) found.push(`${relative(HUB, f)}: ${b}`);
    }
    expect(found).toEqual([]);

    // 2. No useMutation given credentials: the credential submit lives in
    // add-domain-sheet.tsx and replace-token-sheet.tsx and calls api.POST
    // directly. Neither sheet uses useMutation, and no file both uses
    // useMutation and mentions credentials.
    const addSheet = read('components/hub-settings/network/add-domain-sheet.tsx');
    const replaceSheet = read('components/hub-settings/network/replace-token-sheet.tsx');
    expect(addSheet).not.toContain('useMutation(');
    expect(replaceSheet).not.toContain('useMutation(');

    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      if (text.includes('useMutation(') && text.toLowerCase().includes('credential')) {
        found.push(`${relative(HUB, f)}: useMutation + credentials`);
      }
    }
    expect(found).toEqual([]);

    // 3. DNS routes: /api/domains/{name}/dns and /api/dns/main, with refresh=1,
    // /dns/apply and /dnssec.
    const section = read('components/hub-settings/sections/network.tsx');
    const allNetworkText = files.map((f) => readFileSync(f, 'utf8')).join('\n') + '\n' + section;
    expect(allNetworkText).toContain('/api/domains/{name}/dns');
    expect(allNetworkText).toContain('/api/dns/main');
    expect(allNetworkText).toContain("refresh: '1'");
    expect(allNetworkText).toContain('/dns/apply');
    expect(allNetworkText).toContain('/dnssec');

    // 4. DNSSEC never disables signing: enable: false and the word disable
    // appear nowhere in dns-dnssec.tsx.
    const dnssec = read('components/hub-settings/network/dns-dnssec.tsx');
    expect(dnssec).not.toContain('enable: false');
    expect(dnssec.toLowerCase()).not.toContain('disable');

    // 5. Hub only: no file under ui/apps/people/ imports from
    // components/hub-settings/network/ (the old TestDNSPanelEmbedded's
    // "the people listener never serves dns.js").
    const peopleDir = join(UI, PEOPLE_DIR);
    const peopleFiles = sources(peopleDir);
    expect(peopleFiles.length).toBeGreaterThan(5);
    for (const f of peopleFiles) {
      const text = readFileSync(f, 'utf8');
      if (text.includes('components/hub-settings/network')) {
        found.push(`${relative(UI, f)}: imports hub-settings/network`);
      }
    }
    expect(found).toEqual([]);
  });
});
