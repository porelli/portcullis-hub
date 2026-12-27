/**
 * The fixture Hub the Playwright suite runs against: TestUIFixtureHub
 * (internal/httpapi/nextui_fixture_test.go), a Go test that serves the
 * real Hub handlers with HUB_DEV=1 HUB_UI=next (the embedded ui/dist, so
 * `npm run build` first) on two loopback ports, the Hub listener and the
 * people listener. GETs with a file under
 * internal/httpapi/testdata/uismoke/next/<listener>/ (the path with "/"
 * as "_", plus ".json") are answered from it, as check.js's mocks are;
 * everything else goes to the real handler, signed in.
 *
 * PC_E2E_HUB_PORT / PC_E2E_PEOPLE_PORT move the ports (defaults 18931,
 * 18932).
 */
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));

/** The repository root (go test runs from there). */
export const REPO_ROOT = resolve(here, '..', '..');

const port = (name: string, fallback: number) => {
  const v = process.env[name];
  if (!v) return fallback;
  if (!/^\d{2,5}$/.test(v)) throw new Error(`${name} must be a port number, got ${JSON.stringify(v)}`);
  return Number(v);
};

export const HUB_PORT = port('PC_E2E_HUB_PORT', 18931);
export const PEOPLE_PORT = port('PC_E2E_PEOPLE_PORT', 18932);

/** The Hub listener's root and the people listener's root (trailing slash). */
export const HUB_URL = `http://127.0.0.1:${HUB_PORT}/`;
export const PEOPLE_URL = `http://127.0.0.1:${PEOPLE_PORT}/`;

/** The session fixtures' long values (Review Focus 5: no horizontal scroll at 390 px). */
export const LONG_PORTAL_NAME = 'Portcullis of the Very Long Named Organisation for Overflows';
export const LONG_EMAIL = 'abc.very.long.address.for.overflow.checks@people.example.org';

/** The fixture Hub's domain, and the people header it draws ("People · <domain>", Plan 9.0; the Hub's is the portal name). */
export const DOMAIN = 'example.org';
export const PEOPLE_HEADER = `People · ${DOMAIN}`;

/** The Hub's header title on its pages with the nav (Plan 11 Task 4: "Hub · <domain>"); its confirm page keeps the portal name. */
export const HUB_HEADER = `Hub · ${DOMAIN}`;

/** The header title each listener draws on the confirm page (the focused layout) for the fixture sessions. */
export const headerTitle = (root: string) => (root === PEOPLE_URL ? PEOPLE_HEADER : LONG_PORTAL_NAME);

/** Playwright's webServer entry for the fixture Hub. */
export const fixtureHubServer = {
  command: "go test ./internal/httpapi/ -run '^TestUIFixtureHub$' -count=1 -timeout 0",
  cwd: REPO_ROOT,
  url: `${HUB_URL}healthz`,
  env: {
    HUB_DEV: '1',
    HUB_UI: 'next',
    PORTCULLIS_UI_FIXTURE_HUB: `127.0.0.1:${HUB_PORT},127.0.0.1:${PEOPLE_PORT}`,
  },
  // The first run compiles the httpapi test binary.
  timeout: 300_000,
  reuseExistingServer: !process.env.CI,
  stdout: 'pipe' as const,
  stderr: 'pipe' as const,
  // SIGTERM: the test returns and its temp dirs are removed.
  gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 10_000 },
};
