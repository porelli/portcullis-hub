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
