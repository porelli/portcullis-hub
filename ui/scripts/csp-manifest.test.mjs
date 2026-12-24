import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { writeFileSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { execSync } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Helper to hash script text as the browser does (UTF-8 bytes, base64 sha256)
function hashScript(text) {
  return 'sha256-' + createHash('sha256').update(text, 'utf8').digest('base64');
}

// Helper to run csp-manifest.mjs on a test directory
function runManifest(distPath) {
  const scriptPath = join(__dirname, 'csp-manifest.mjs');
  try {
    execSync(`node "${scriptPath}" "${distPath}"`, { encoding: 'utf8', stdio: 'pipe' });
    return { success: true };
  } catch (error) {
    return { success: false, exitCode: error.status, stderr: error.stderr };
  }
}

describe('csp-manifest', () => {
  describe('inline script hashing', () => {
    it('hashes inline script blocks and ignores external scripts', () => {
      const tmpDir = join(__dirname, '.test-tmp-inline');
      rmSync(tmpDir, { recursive: true, force: true });
      mkdirSync(tmpDir, { recursive: true });

      const script1 = 'console.log("hello");';
      const script2 = 'alert("world");';
      const html = `<!DOCTYPE html>
<html>
<head>
  <script>${script1}</script>
  <script src="/external.js"></script>
  <script type="module">${script2}</script>
</head>
<body></body>
</html>`;

      writeFileSync(join(tmpDir, 'test.html'), html);

      const result = runManifest(tmpDir);
      expect(result.success).toBe(true);

      // Read the generated manifest
      const manifest = JSON.parse(
        readFileSync(join(tmpDir, 'csp.json'), 'utf8')
      );

      const hash1 = hashScript(script1);
      const hash2 = hashScript(script2);

      expect(manifest['test.html']).toBeDefined();
      expect(manifest['test.html']).toContain(hash1);
      expect(manifest['test.html']).toContain(hash2);
      expect(manifest['test.html'].length).toBe(2);

      rmSync(tmpDir, { recursive: true, force: true });
    });
  });

  describe('inline event handler detection', () => {
    it('rejects onclick attributes', () => {
      const tmpDir = join(__dirname, '.test-tmp-onclick');
      rmSync(tmpDir, { recursive: true, force: true });
      mkdirSync(tmpDir, { recursive: true });

      const html = `<!DOCTYPE html>
<html>
<body>
  <button onclick="alert('test')">Click</button>
</body>
</html>`;

      writeFileSync(join(tmpDir, 'onclick.html'), html);

      const result = runManifest(tmpDir);
      expect(result.success).toBe(false);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain('inline event handler in');
      expect(result.stderr).toContain('onclick.html');

      rmSync(tmpDir, { recursive: true, force: true });
    });

    it('rejects onload attributes', () => {
      const tmpDir = join(__dirname, '.test-tmp-onload');
      rmSync(tmpDir, { recursive: true, force: true });
      mkdirSync(tmpDir, { recursive: true });

      const html = `<!DOCTYPE html>
<html>
<body onload="init()">
</body>
</html>`;

      writeFileSync(join(tmpDir, 'onload.html'), html);

      const result = runManifest(tmpDir);
      expect(result.success).toBe(false);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain('inline event handler in');

      rmSync(tmpDir, { recursive: true, force: true });
    });
  });

  describe('non-executing script types', () => {
    it('does not hash application/json script blocks', () => {
      const tmpDir = join(__dirname, '.test-tmp-json');
      rmSync(tmpDir, { recursive: true, force: true });
      mkdirSync(tmpDir, { recursive: true });

      const execScript = 'console.log("exec");';
      const html = `<!DOCTYPE html>
<html>
<head>
  <script type="application/json">{"data": "value"}</script>
  <script type="application/ld+json">{"@context": "..."}</script>
  <script>${execScript}</script>
</head>
<body></body>
</html>`;

      writeFileSync(join(tmpDir, 'json.html'), html);

      const result = runManifest(tmpDir);
      expect(result.success).toBe(true);

      const manifest = JSON.parse(
        readFileSync(join(tmpDir, 'csp.json'), 'utf8')
      );

      const hash = hashScript(execScript);
      expect(manifest['json.html']).toEqual([hash]);

      rmSync(tmpDir, { recursive: true, force: true });
    });
  });

  // Replaces TestPagesLoadEachScriptOnce: a page loading a script twice
  // runs its listeners twice.
  describe('each script once', () => {
    it('a page loading a script twice fails the build', () => {
      const tmpDir = join(__dirname, '.test-tmp-twice');
      rmSync(tmpDir, { recursive: true, force: true });
      mkdirSync(join(tmpDir, 'access'), { recursive: true });

      writeFileSync(join(tmpDir, 'access', 'index.html'), `<!DOCTYPE html>
<html>
<head>
  <script src="/_next/static/x.js"></script>
  <script src="/_next/static/y.js"></script>
</head>
<body><script src="/_next/static/x.js"></script></body>
</html>`);

      const result = runManifest(tmpDir);
      expect(result.success).toBe(false);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain(join('access', 'index.html'));
      expect(result.stderr).toContain('loads /_next/static/x.js twice');

      rmSync(tmpDir, { recursive: true, force: true });
    });

    it('two identical inline scripts fail the build', () => {
      const tmpDir = join(__dirname, '.test-tmp-twice-inline');
      rmSync(tmpDir, { recursive: true, force: true });
      mkdirSync(tmpDir, { recursive: true });

      const s = 'self.__next_f.push([0]);';
      writeFileSync(join(tmpDir, 'dup.html'), `<!DOCTYPE html>
<html><head><script>${s}</script></head><body><script>${s}</script></body></html>`);

      const result = runManifest(tmpDir);
      expect(result.success).toBe(false);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain('dup.html');
      expect(result.stderr).toContain('the same inline script twice');

      rmSync(tmpDir, { recursive: true, force: true });
    });

    it('different scripts on one page and the same script on two pages pass', () => {
      const tmpDir = join(__dirname, '.test-tmp-once');
      rmSync(tmpDir, { recursive: true, force: true });
      mkdirSync(tmpDir, { recursive: true });

      const page = `<!DOCTYPE html>
<html><head><script src="/_next/static/x.js"></script><script src="/_next/static/y.js"></script>
<script>a()</script><script>b()</script></head><body></body></html>`;
      writeFileSync(join(tmpDir, 'one.html'), page);
      writeFileSync(join(tmpDir, 'two.html'), page);

      const result = runManifest(tmpDir);
      expect(result.success).toBe(true);
      const manifest = JSON.parse(readFileSync(join(tmpDir, 'csp.json'), 'utf8'));
      expect(manifest['one.html'].length).toBe(2);

      rmSync(tmpDir, { recursive: true, force: true });
    });
  });

  describe('javascript: URL detection', () => {
    it('rejects javascript: URLs in href', () => {
      const tmpDir = join(__dirname, '.test-tmp-jsurl');
      rmSync(tmpDir, { recursive: true, force: true });
      mkdirSync(tmpDir, { recursive: true });

      const html = `<!DOCTYPE html>
<html>
<body>
  <a href="javascript:void(0)">Link</a>
</body>
</html>`;

      writeFileSync(join(tmpDir, 'jsurl.html'), html);

      const result = runManifest(tmpDir);
      expect(result.success).toBe(false);
      expect(result.exitCode).toBe(1);

      rmSync(tmpDir, { recursive: true, force: true });
    });
  });
});
