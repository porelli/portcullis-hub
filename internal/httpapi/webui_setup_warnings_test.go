package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// TestSetupResourceWarnings checks that the setup form shows resource
// warnings when an app needs more RAM or disk than the server has. It runs
// a headless Chromium test with a mocked /api/usage response that reports
// low memory and disk, opens a template's setup form, and verifies the
// warnings appear.
func TestSetupResourceWarnings(t *testing.T) {
	skip := func(why string) {
		if os.Getenv("PORTCULLIS_UI_SMOKE") == "require" {
			t.Fatal(why)
		}
		t.Skip(why)
	}
	node, err := exec.LookPath("node")
	if err != nil {
		skip("node not installed")
	}
	if out, err := exec.Command(node, "-e", "require.resolve('playwright')").CombinedOutput(); err != nil {
		skip("playwright not resolvable from node (set NODE_PATH): " + strings.TrimSpace(string(out)))
	}
	s, _, _ := newDirFixture(t, nil)
	h, err := s.Handler()
	if err != nil {
		t.Fatal(err)
	}
	testDir := t.TempDir()
	testScript := filepath.Join(testDir, "check-warnings.js")
	// Write the test script
	script := `const { chromium } = require('playwright');
(async () => {
  const base = process.argv[2];
  const opts = process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {};
  const b = await chromium.launch(opts);
  const p = await b.newPage({ viewport: { width: 1400, height: 900 } });

  const bad = [];
  const say = (ok, what) => { if (!ok) bad.push(what); };

  // Mock /api/usage to return low memory and disk
  await p.route('**/api/usage', async r => {
    await r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        hosts: {
          primary: {
            id: 'primary',
            memory_bytes: 2 * 1024 * 1024 * 1024, // 2 GiB total
            mem_used_bytes: 1024 * 1024 * 1024,   // 1 GiB used = 1 GiB free
            disk_free_bytes: 5 * 1024 * 1024 * 1024, // 5 GiB free
          }
        }
      })
    });
  });

  // Mock /api/templates with a template that needs more resources
  await p.route('**/api/templates', async r => {
    await r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([{
        id: 'test-app',
        template: 'test-app',
        source: 'official',
        category_rank: 1,
        category_label: 'Test',
        routerless: false,
        mail_provider: false,
        logo_url: '',
        manifest: {
          name: 'Test App',
          description: 'A test app',
          category: 'test',
          tags: [],
          instances: 'single',
          auth: { method: 'builtin', sso: false },
          resources: {
            min_memory_mib: 2048,  // 2 GiB (needs more than 1 GiB free)
            min_disk_gib: 10,       // 10 GiB (needs more than 5 GiB free)
          }
        }
      }])
    });
  });

  // Mock /api/instances/defaults
  await p.route('**/api/instances/defaults*', async r => {
    await r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ id: 'test-app', domain: 'test.example.com', subdomains: {} })
    });
  });

  await p.goto(base + '/#marketplace');
  await p.waitForTimeout(1500);

  // Open the setup form
  const hasCard = await p.$('[data-mkt-open="test-app"]');
  say(!!hasCard, 'test-app card not found');
  if (hasCard) {
    await p.click('[data-mkt-open="test-app"]');
    await p.waitForTimeout(800);

    // Click Install to open setup
    const hasInstall = await p.$('[data-mkt-install]');
    say(!!hasInstall, 'Install button not found');
    if (hasInstall) {
      await p.click('[data-mkt-install]');
      await p.waitForTimeout(1000);

      // Check for resource warnings
      const warnings = await p.evaluate(() => {
        const els = document.querySelectorAll('.setup-warn');
        return Array.from(els).map(el => el.textContent);
      });

      say(warnings.length === 2, 'expected 2 warnings, got ' + warnings.length + ': ' + JSON.stringify(warnings));
      say(warnings.some(w => w.includes('RAM') || w.includes('memory')), 'no RAM warning found');
      say(warnings.some(w => w.includes('disk')), 'no disk warning found');

      // Verify the warnings mention the correct figures
      const ramWarn = warnings.find(w => w.includes('RAM') || w.includes('memory'));
      if (ramWarn) {
        say(ramWarn.includes('2') && ramWarn.includes('1'), 'RAM warning has wrong figures: ' + ramWarn);
      }

      const diskWarn = warnings.find(w => w.includes('disk'));
      if (diskWarn) {
        say(diskWarn.includes('10') && diskWarn.includes('5'), 'disk warning has wrong figures: ' + diskWarn);
      }
    }
  }

  process.stdout.write(JSON.stringify(bad));
  await b.close();
})().catch(e => {
  process.stdout.write(JSON.stringify(['check failed: ' + e.message]));
  process.exit(0);
});`
	if err := os.WriteFile(testScript, []byte(script), 0644); err != nil {
		t.Fatal(err)
	}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.Header.Set(ProxySecretHeader, testSecret)
		r.Header.Set("X-Forwarded-User", "root")
		h.ServeHTTP(w, r)
	}))
	defer srv.Close()

	out, err := exec.Command(node, testScript, srv.URL).Output()
	if err != nil {
		t.Fatalf("node: %v: %s", err, out)
	}
	var bad []string
	if err := json.Unmarshal(out, &bad); err != nil {
		t.Fatalf("%v: %s", err, out)
	}
	for _, b := range bad {
		if strings.HasPrefix(b, "check failed: ") && strings.Contains(b, "Executable doesn't exist") {
			skip(b)
		}
	}
	for _, b := range bad {
		t.Error(b)
	}
}
