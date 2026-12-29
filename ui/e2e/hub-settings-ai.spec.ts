/**
 * Settings → AI (Plan 7e) in every project ({chromium, webkit, firefox} ×
 * {phone 390×844, desktop 1440×900}) and both themes, against the fixture
 * Hub with hub-settings-ai-fixtures.ts' scenarios: both cards, the status
 * line and the jump links; no gate and no provider; the master switch
 * with a dirty form (Review Focus 5); a save with consequences; adding an
 * Azure provider (a deployments error caught before any request, the key
 * only on its own secret PUT); one secret failing (Review Focus 1);
 * deleting a provider an AI page selects (Review Focus 4); the deep links
 * (the old hash, the URL, an unknown provider and field: Review Focus 3);
 * the phone; and an impersonating admin. The helpers' guard fails any
 * test on a console error or CSP violation.
 */
import type { Locator, Page } from '@playwright/test';
import { allowFailedLoad, readRecorded } from './apps-fixtures';
import { HUB_URL } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, test } from './helpers';
import { isPhone, openSettings } from './hub-settings-fixtures';
import {
  KINDS,
  RECORDED_AI,
  SECRET_REFUSAL,
  SPARE_IN_USE,
  routeAI,
  type AIRoutes,
} from './hub-settings-ai-fixtures';
import { READ_ONLY, expectReadOnly } from './plan5-fixtures';

const MASTER = 'AI support (master switch)';
const STATUS = 'AI support is on · 2 of 3 clients offered · 2 model providers';
const JUMPS = ['AI support', 'Clients', 'Portcullis MCP', 'Connection length', 'Rate limits', 'Allowed origins', 'Model providers'];
const AZURE_KEY = 'sk-e2e-azure-0f9c3a7d1b5e';
const BAD_KEY = "sk-e2e-it's-bad-4c1d";
const AZURE_ERR = 'Line 2: write “deployment = model” (mini-eu gpt-4o-mini).';

const root = (page: Page) => page.locator('#ai-root');
const status = (page: Page) => page.locator('[data-settings-status]');
const dialog = (page: Page, name: string | RegExp) =>
  page.getByRole('alertdialog', { name }).or(page.getByRole('dialog', { name }));
const toast = (page: Page, text: string) => page.locator('[data-sonner-toast]').filter({ hasText: text });
const row = (page: Page, name: string) => page.locator(`#ai-providers [data-ai-provider="${name}"]`);
const aiWrites = (routes: AIRoutes) => routes.sent.filter((s) => s.path.startsWith('/api/ai/'));
const providerReads = (routes: AIRoutes) => routes.urls.filter((u) => new URL(u).pathname === '/api/ai/providers').length;

/** /settings/<query> with both cards drawn. */
async function openAI(page: Page, query = '?section=ai') {
  await openSettings(page, query);
  await expect(root(page).locator('#ai-support #ai-settings-form')).toBeVisible();
  await expect(root(page).locator('#ai-providers')).toBeVisible();
}

/** A provider's delete control: the ⋯ menu's Delete… at md and up, the trash button below. */
async function deleteControl(page: Page, name: string): Promise<Locator> {
  if (isPhone(page)) return row(page, name).getByRole('button', { name: `Delete ${name}` });
  await row(page, name).getByRole('button', { name: `More actions for ${name}` }).click();
  const item = page.getByRole('menuitem', { name: /^Delete…/ });
  await expect(item).toBeVisible();
  return item;
}

/** The secret appears in no request but its own PUT, no URL, no input, no page text and no storage. */
async function expectKeyOnlyIn(page: Page, routes: AIRoutes, key: string, path: string) {
  const carrying = routes.sent.filter((s) => JSON.stringify(s.body ?? null).includes(key));
  expect(carrying).toEqual([{ method: 'PUT', path, body: { value: key } }]);
  expect(routes.urls.filter((u) => u.includes(key) || decodeURIComponent(u).includes(key))).toEqual([]);
  expect(page.url()).not.toContain(key);
  const leaks = await page.evaluate((k) => {
    const out: string[] = [];
    if (document.documentElement.outerHTML.includes(k)) out.push('the DOM');
    for (const i of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')) {
      if (i.value.includes(k)) out.push(`input #${i.id}`);
    }
    for (const s of [localStorage, sessionStorage]) {
      for (let n = 0; n < s.length; n++) if ((s.getItem(s.key(n)!) ?? '').includes(k)) out.push('storage');
    }
    return out;
  }, key);
  expect(leaks).toEqual([]);
}

test('the AI recorded fixtures match their data', () => {
  for (const [name, want] of Object.entries(RECORDED_AI)) expect(readRecorded(name), name).toEqual(want);
  expect(KINDS.map((k) => k.kind)).toEqual(['litellm', 'openai_compatible', 'anthropic', 'openai', 'google', 'bedrock', 'azure_openai']);
});

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('ai section', async ({ page }) => {
      const routes = await routeAI(page, 'base');
      await openAI(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(status(page)).toHaveText(STATUS);
      const jumps = root(page).getByRole('navigation', { name: 'On this page' }).getByRole('link');
      await expect(jumps).toHaveText(JUMPS);

      // The AI support card as read: the switch on, the clients, the limits, the origins.
      await expect(page.getByRole('switch', { name: MASTER })).toHaveAttribute('aria-checked', 'true');
      await expect(page.locator('[data-ai-client="claude"][data-ai-flag="offered"]')).toBeChecked();
      await expect(page.locator('[data-ai-client="claude"][data-ai-flag="admin"]')).toBeChecked();
      await expect(page.locator('[data-ai-client="claude_code"][data-ai-flag="admin"]')).not.toBeChecked();
      await expect(page.locator('[data-ai-client="generic"][data-ai-flag="offered"]')).not.toBeChecked();
      await expect(page.locator('#ai-idle')).toHaveValue('14');
      await expect(page.locator('#ai-max')).toHaveValue('60');
      await expect(page.locator('#ai-idle-hint')).toHaveText('days (1–30)');
      await expect(page.locator('#ai-lim-person_rpm')).toHaveValue('240');
      await expect(page.locator('#ai-lim-fanout-hint')).toHaveText('at most 4');
      await expect(page.locator('#ai-origins')).toHaveValue('https://claude.ai');
      await expect(root(page).locator('[data-ai-no-gate]')).toHaveCount(0);
      await expect(root(page).locator('#ai-mcp')).toContainText('hub.example.org/mcp');

      // The providers, in the recorded order.
      expect(await root(page).locator('[data-ai-provider]').evaluateAll((r) => r.map((e) => e.getAttribute('data-ai-provider')))).toEqual([
        'ollama',
        'anthropic',
      ]);
      for (const t of ['Ollama on the NAS', 'http://nas.lan:11434/v1', 'llama3.3, qwen2.5-coder · also fetched', 'not set (Ollama needs none)']) {
        await expect(row(page, 'ollama')).toContainText(t);
      }
      for (const t of ['Anthropic', 'claude-sonnet-4-5', 'set · updated 3 Dec 2026', 'openwebui-kids']) {
        await expect(row(page, 'anthropic')).toContainText(t);
      }

      // A jump link scrolls to Rate limits.
      await jumps.filter({ hasText: 'Rate limits' }).click();
      await expect(root(page).locator('#ai-limits')).toBeInViewport();
      await expect(jumps.filter({ hasText: 'Rate limits' })).toHaveAttribute('aria-current', 'true');

      expect(routes.sent).toEqual([]);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('no gate', async ({ page }) => {
      await routeAI(page, 'nogate');
      await openAI(page);
      await expect(root(page).locator('[data-ai-no-gate]')).toContainText('This core has no mcp-gate.');
      await expect(status(page)).toHaveText('AI support is on, but every request is refused: no mcp-gate');
      await expectNoA11yViolations(page);
    });

    test('no provider', async ({ page }) => {
      const routes = await routeAI(page, 'empty');
      await openAI(page);
      await expect(root(page).locator('#ai-providers')).toContainText('No model provider yet.');
      await expect(root(page).locator('[data-ai-provider]')).toHaveCount(0);
      await expect(root(page).locator('[data-ai-prov-add]')).toBeVisible();
      await expect(status(page)).toHaveText('AI support is on · 2 of 3 clients offered · 0 model providers');
      expect(routes.sent).toEqual([]);
    });

    test('master switch', async ({ page }) => {
      const routes = await routeAI(page, 'base');
      await openAI(page);
      // A change in the form first (Review Focus 5: the switch keeps it).
      await page.locator('#ai-lim-resource_rpm').fill('90');
      const changes = root(page).locator('#ai-support [data-card-changes]');
      await expect(changes).toHaveText('1 change');

      const sw = page.getByRole('switch', { name: MASTER });
      await sw.click();
      const dlg = dialog(page, 'Switch AI support off?');
      await expect(dlg).toBeVisible();
      await expect(dlg).toContainText(
        'Switching AI support off refuses every AI request and restarts every enabled app whose AI support is switched on.'
      );
      await expectNoA11yViolations(page);
      await dlg.getByRole('button', { name: 'Switch off' }).click();
      await expect(toast(page, 'AI support is switched off.')).toBeVisible();
      await expect(sw).toHaveAttribute('aria-checked', 'false');
      await expect(status(page)).toHaveText('AI support is off · 2 of 3 clients offered · 2 model providers');

      // The draft kept its change and its count; the switch sent only enabled.
      await expect(page.locator('#ai-lim-resource_rpm')).toHaveValue('90');
      await expect(changes).toHaveText('1 change');
      expect(aiWrites(routes)).toEqual([{ method: 'PUT', path: '/api/ai/settings', body: { enabled: false } }]);
    });

    test('save with consequences', async ({ page }) => {
      const routes = await routeAI(page, 'base');
      await openAI(page);
      const save = root(page).locator('[data-ai-save]');

      // Out of bounds: refused at the field, Save off, nothing sent.
      await page.locator('#ai-idle').fill('31');
      await expect(page.locator('#ai-idle-err')).toHaveText('Between 1 and 30.');
      await expect(page.locator('#ai-idle')).toHaveAttribute('aria-invalid', 'true');
      await expect(save).toBeDisabled();
      await page.locator('#ai-idle').fill('14');
      await expect(page.locator('#ai-idle-err')).toHaveText('');

      // Untick Claude Code: the footer line, then the dialog.
      await page.locator('[data-ai-client="claude_code"][data-ai-flag="offered"]').uncheck();
      await expect(root(page).locator('[data-ai-save-warning]')).toHaveText('Claude Code unticked: its connections end on save');
      await expect(root(page).locator('#ai-support [data-card-changes]')).toHaveText('1 change');
      await save.click();
      const dlg = dialog(page, 'Save the AI settings?');
      await expect(dlg).toBeVisible();
      await expect(dlg.locator('[data-ai-save-warnings] li')).toHaveText([
        "Unticking Claude Code deletes its Keycloak client: everyone's connections through it end.",
      ]);
      await expectNoA11yViolations(page);
      await dlg.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(root(page).locator('#ai-settings-result')).toHaveText('Saved.');
      await expect(toast(page, 'AI settings saved.')).toBeVisible();
      await expect(status(page)).toHaveText('AI support is on · 1 of 3 clients offered · 2 model providers');
      await expect(root(page).locator('#ai-support [data-card-changes]')).toHaveText('No changes');

      // Only what changed.
      expect(aiWrites(routes)).toEqual([
        { method: 'PUT', path: '/api/ai/settings', body: { clients: { claude_code: { offered: false } } } },
      ]);
    });

    test('add a provider', async ({ page }) => {
      const routes = await routeAI(page, 'base');
      await openAI(page);
      await root(page).locator('[data-ai-prov-add]').click();
      const sheet = dialog(page, 'Add a model provider');
      await expect(sheet).toBeVisible();
      await expect(page.locator('#ai-prov-name')).toBeFocused();
      // Only the offered kinds (google isn't), from the API.
      await expect(page.locator('#ai-prov-kind option')).toHaveText(KINDS.filter((k) => k.offered).map((k) => k.label));
      await page.locator('#ai-prov-kind').selectOption({ label: 'Azure OpenAI' });
      await page.locator('#ai-prov-name').fill('azure-eu');
      await page.locator('#ai-prov-label').fill('Azure EU');
      await expect(sheet.locator('[data-ai-egress]')).toHaveText(
        'What people send on the AI page, and what their apps return to it, goes to Azure EU.'
      );
      await page.locator('[data-ai-field="instance_name"]').fill('contoso-eu');
      await page.locator('[data-ai-field="api_version"]').fill('2024-10-21');

      // A bad deployments line: its error at the field, nothing sent, the key input emptied.
      const deployments = page.locator('#ai-prov-deployments');
      await deployments.fill('gpt4o-eu = gpt-4o\nmini-eu gpt-4o-mini');
      await page.locator('#ai-sec-key').fill(AZURE_KEY);
      await sheet.getByRole('button', { name: 'Add provider' }).click();
      await expect(sheet.locator('#ai-prov-deployments-err')).toHaveText(AZURE_ERR);
      await expect(page.locator('#ai-sec-key')).toHaveValue('');
      expect(aiWrites(routes)).toEqual([]);
      await expectNoA11yViolations(page);

      // Fixed, the key typed again: the definition, then the key on its own PUT.
      await deployments.fill('gpt4o-eu = gpt-4o\nmini-eu = gpt-4o-mini');
      await page.locator('#ai-sec-key').fill(AZURE_KEY);
      const reads = providerReads(routes);
      await sheet.getByRole('button', { name: 'Add provider' }).click();
      await expect(toast(page, 'Model provider azure-eu saved.')).toBeVisible();
      await expect(sheet).toBeHidden();
      await expect(row(page, 'azure-eu')).toContainText('Azure EU');
      await expect(row(page, 'azure-eu')).toContainText('set · updated');
      expect(providerReads(routes)).toBeGreaterThan(reads);

      expect(aiWrites(routes)).toEqual([
        {
          method: 'POST',
          path: '/api/ai/providers',
          body: {
            name: 'azure-eu',
            label: 'Azure EU',
            kind: 'azure_openai',
            instance_name: 'contoso-eu',
            api_version: '2024-10-21',
            deployments: { 'gpt4o-eu': 'gpt-4o', 'mini-eu': 'gpt-4o-mini' },
            models: { fetch: false, list: [] },
            credentials: 'admin',
          },
        },
        { method: 'PUT', path: '/api/ai/providers/azure-eu/secrets/key', body: { value: AZURE_KEY } },
      ]);
      await expectKeyOnlyIn(page, routes, AZURE_KEY, '/api/ai/providers/azure-eu/secrets/key');
      await expect(status(page)).toHaveText('AI support is on · 2 of 3 clients offered · 3 model providers');

      // The new provider, unused: deleted after its dialog. On a phone the
      // saved toast can sit over the row's Delete, and a pointer left on it
      // (where the sheet's Add provider was) pauses its timer: the click
      // would wait on it forever. Move off it and let it go first.
      await page.mouse.move(0, 0);
      await expect(toast(page, 'Model provider azure-eu saved.')).toBeHidden({ timeout: 15_000 });
      await (await deleteControl(page, 'azure-eu')).click();
      const del = dialog(page, 'Delete the model provider Azure EU (azure-eu)?');
      await expect(del).toContainText('Its secrets are removed.');
      await del.getByRole('button', { name: 'Delete the provider' }).click();
      await expect(toast(page, 'Model provider azure-eu deleted.')).toBeVisible();
      await expect(row(page, 'azure-eu')).toHaveCount(0);
      expect(aiWrites(routes).at(-1)).toEqual({ method: 'DELETE', path: '/api/ai/providers/azure-eu', body: null });
      await expectNoHorizontalScroll(page);
    });

    test('one secret fails', async ({ page, pageErrors }) => {
      const routes = await routeAI(page, 'secret-fails');
      await openAI(page);
      // Opened from the keyboard (WebKit doesn't focus a clicked button): the focus comes back to it.
      const edit = row(page, 'ollama').locator('[data-ai-prov-edit="ollama"]');
      await edit.focus();
      await page.keyboard.press('Enter');
      const sheet = dialog(page, 'Edit ollama');
      await expect(sheet).toBeVisible();
      await expect(sheet.locator('[data-ai-prov-restarts]')).toContainText('Saving a change restarts librechat');
      await page.locator('#ai-sec-key').fill(BAD_KEY);
      const reads = providerReads(routes);
      await sheet.getByRole('button', { name: 'Save provider' }).click();

      // Review Focus 1: the definition saved, the key refused; the sheet stays open.
      await expect(sheet.locator('[data-ai-prov-saved]')).toHaveText('Provider saved. Restarting: librechat.');
      await expect(sheet.locator('[data-ai-prov-failed]')).toHaveText(`secret key: 400 ${SECRET_REFUSAL}.`);
      await expect(sheet.getByRole('alert').filter({ hasText: 'secret key:' })).toHaveCount(1);
      await expect(sheet.locator('[data-ai-prov-again]')).toHaveText('Type the failed secret again.');
      await expect(page.locator('#ai-sec-key')).toHaveValue('');
      await expect(page.locator('[data-ai-secret-status="key"]')).toHaveText('not set');
      await expect(sheet).toBeVisible();
      await expect.poll(() => providerReads(routes)).toBeGreaterThan(reads);
      await expect(toast(page, 'saved')).toHaveCount(0);
      await expectNoA11yViolations(page);

      const writes = aiWrites(routes);
      expect(writes.map((s) => `${s.method} ${s.path}`)).toEqual(['PUT /api/ai/providers/ollama', 'PUT /api/ai/providers/ollama/secrets/key']);
      // The definition carries no secret.
      expect(writes[0]!.body).toEqual({
        name: 'ollama',
        label: 'Ollama on the NAS',
        kind: 'openai_compatible',
        base_url: 'http://nas.lan:11434/v1',
        models: { fetch: true, list: ['llama3.3', 'qwen2.5-coder'] },
        credentials: 'admin',
      });
      await expectKeyOnlyIn(page, routes, BAD_KEY, '/api/ai/providers/ollama/secrets/key');

      // Cancel closes it; the focus goes back to Edit….
      await sheet.getByRole('button', { name: 'Cancel' }).click();
      await expect(sheet).toBeHidden();
      await expect(edit).toBeFocused();
      allowFailedLoad(pageErrors, 400);
    });

    test('delete in use', async ({ page, pageErrors }) => {
      const routes = await routeAI(page, 'delete-in-use');
      await openAI(page);

      // anthropic is selected: the refusal, Close only, nothing sent (Review Focus 4).
      await (await deleteControl(page, 'anthropic')).click();
      const dlg = dialog(page, 'Delete the model provider Anthropic (anthropic)?');
      await expect(dlg).toBeVisible();
      await expect(dlg.getByRole('alert')).toHaveText(
        'Refused while an AI page selects it: librechat, openwebui-kids. Pick another provider in their AI tab first.'
      );
      // No approve button: the footer's Close and the × (also "Close") only.
      await expect(dlg.locator('[data-ai-prov-del-go]')).toHaveCount(0);
      const names = await dlg.getByRole('button').evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-label') || (b.textContent || '').trim()));
      expect(new Set(names)).toEqual(new Set(['Close']));
      await expect(dlg.locator('[data-ai-prov-del-cancel="anthropic"]')).toHaveText('Close');
      await expectNoA11yViolations(page);
      await dlg.locator('[data-ai-prov-del-cancel="anthropic"]').click();
      await expect(dlg).toBeHidden();
      expect(aiWrites(routes)).toEqual([]);

      // spare was free as read; the Hub refuses: librechat selected it meanwhile.
      await (await deleteControl(page, 'spare')).click();
      const spare = dialog(page, 'Delete the model provider Spare OpenAI (spare)?');
      await spare.getByRole('button', { name: 'Delete the provider' }).click();
      const note = spare.locator('[data-in-use]');
      await expect(note).toContainText(SPARE_IN_USE);
      await expect(note.getByRole('link', { name: 'App librechat' })).toHaveAttribute('href', /\/apps\/instance\/\?id=librechat/);
      await expect(spare).toBeVisible();
      await expect(toast(page, 'deleted')).toHaveCount(0);
      await expectNoA11yViolations(page);
      expect(aiWrites(routes)).toEqual([{ method: 'DELETE', path: '/api/ai/providers/spare', body: null }]);
      allowFailedLoad(pageErrors, 409);
    });

    test('deep links', async ({ page }) => {
      const routes = await routeAI(page, 'base');
      const opened = async () => {
        const sheet = dialog(page, 'Edit ollama');
        await expect(sheet).toBeVisible();
        await expect(page.locator('#ai-sec-key')).toBeFocused();
        await expect(page.locator('[data-ai-secret-row="key"]')).toHaveAttribute('data-ai-flash', '');
        await page.waitForURL(`${HUB_URL}settings/?section=ai`);
        await page.keyboard.press('Escape');
        await expect(sheet).toBeHidden();
      };

      // The old hash (the Portcullis MCP's old link), loaded at the Hub's
      // root: /settings/?section=ai&provider=ollama&field=key.
      await page.goto(`${HUB_URL}#settings/ai?provider=ollama&field=key`);
      await opened();

      // The URL itself (the modal sheet hides the tablist from the accessibility tree at once).
      await page.goto(new URL('settings/?section=ai&provider=ollama&field=key', HUB_URL).href);
      await expect(page.locator('#tab-settings h1')).toHaveText('Settings');
      await opened();

      // No provider azure: the drawn note, no sheet (Review Focus 3).
      await openAI(page, '?section=ai&provider=azure&field=key');
      const note = root(page).locator('#ai-providers-result [data-ai-link-note]');
      await expect(note).toHaveText('No model provider azure. It may have been deleted; the link came from your AI assistant.');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await page.waitForURL(`${HUB_URL}settings/?section=ai`);
      await expectNoA11yViolations(page);

      // A known provider without that secret field.
      await openAI(page, '?section=ai&provider=ollama&field=x');
      await expect(root(page).locator('[data-ai-link-note]')).toHaveText('Model provider ollama has no secret field x.');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await page.waitForURL(`${HUB_URL}settings/?section=ai`);
      expect(routes.sent).toEqual([]);
    });

    test('phone', async ({ page }) => {
      test.skip(!isPhone(page), 'the 390 px layout');
      await routeAI(page, 'base');
      await openAI(page);
      const vw = page.viewportSize()!;

      // The rate limits: one column.
      const cols = await root(page)
        .locator('#ai-limits .grid')
        .evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(' ').filter(Boolean).length);
      expect(cols).toBe(1);

      // Each provider card keeps Edit… and Delete visible, 44 px.
      for (const name of ['ollama', 'anthropic']) {
        for (const c of [row(page, name).locator(`[data-ai-prov-edit="${name}"]`), row(page, name).getByRole('button', { name: `Delete ${name}` })]) {
          await expect(c).toBeVisible();
          expect((await c.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
      }
      await expectNoHorizontalScroll(page);

      // The sheet: full screen.
      await row(page, 'ollama').locator('[data-ai-prov-edit="ollama"]').click();
      const sheet = dialog(page, 'Edit ollama');
      await expect(sheet).toBeVisible();
      await expect(async () => {
        const box = (await sheet.boundingBox())!;
        expect(Math.round(box.x)).toBe(0);
        expect(Math.round(box.width)).toBe(vw.width);
        expect(Math.round(box.y)).toBeLessThanOrEqual(1);
        expect(Math.round(box.height)).toBeGreaterThanOrEqual(vw.height - 1);
      }).toPass();
      const fits = await sheet.evaluate((e) => e.scrollWidth <= e.clientWidth);
      expect(fits).toBe(true);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('impersonating', async ({ page }) => {
      const routes = await routeAI(page, 'impersonating');
      await openAI(page);
      await expect(page.locator('#pc-imp-banner')).toBeVisible();

      // The master switch, the form's Save and Add: off with the reason; every field off.
      await expectReadOnly(page.getByRole('switch', { name: MASTER }));
      await expectReadOnly(root(page).locator('[data-ai-save]'));
      await expectReadOnly(root(page).locator('[data-ai-prov-add]'));
      for (const c of await root(page).locator('#ai-settings-form input, #ai-settings-form textarea').all()) await expect(c).toBeDisabled();

      // The lists still read.
      await expect(status(page)).toHaveText(STATUS);
      await expect(row(page, 'ollama')).toContainText('Ollama on the NAS');
      await expect(row(page, 'anthropic')).toContainText('set · updated 3 Dec 2026');

      // Delete: off with the reason.
      const del = await deleteControl(page, 'ollama');
      if (isPhone(page)) await expectReadOnly(del);
      else {
        await expect(del).toHaveAttribute('aria-disabled', 'true');
        await expect(del).toContainText(READ_ONLY);
        await del.click({ force: true });
        await page.keyboard.press('Escape');
      }
      await expect(dialog(page, /^Delete the model provider/)).toHaveCount(0);

      // Edit… opens the sheet to read; its Save is off, the secret input too.
      await row(page, 'ollama').locator('[data-ai-prov-edit="ollama"]').click();
      const sheet = dialog(page, 'Edit ollama');
      await expect(sheet).toBeVisible();
      await expectReadOnly(sheet.getByRole('button', { name: 'Save provider' }));
      await expect(page.locator('#ai-sec-key')).toBeDisabled();
      await sheet.getByRole('button', { name: 'Cancel' }).click();
      await expect(sheet).toBeHidden();

      // Nothing was sent.
      expect(routes.sent).toEqual([]);
      await page.mouse.move(5, (page.viewportSize()?.height ?? 800) - 5);
      await expectNoA11yViolations(page);
    });
  });
}
