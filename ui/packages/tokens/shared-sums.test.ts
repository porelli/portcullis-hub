/**
 * Tests for the shared files' SHA256 pin.
 * Task 4: build.mjs must write SHA256SUMS and enforce shared.sha256.
 */

import { describe, test, expect, beforeAll } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const buildScript = join(__dirname, 'build.mjs');
const pinFile = join(__dirname, 'shared.sha256');

describe('shared SHA256 pin', () => {
  test('the built sums are the pinned sums', () => {
    // Build into a temp dir
    const tmpDir = mkdtempSync(join(tmpdir(), 'tokens-build-'));

    try {
      execSync(`node "${buildScript}" --out "${tmpDir}"`, {
        cwd: __dirname,
        encoding: 'utf-8',
      });
    } catch (err: any) {
      // If the pin file doesn't exist yet, we expect a failure
      if (!err.message.includes('ENOENT') && !err.message.includes('no such file')) {
        throw err;
      }
    }

    const builtSums = readFileSync(join(tmpDir, 'SHA256SUMS'), 'utf-8');
    const pinnedSums = readFileSync(pinFile, 'utf-8');

    // Compare line by line to give specific errors
    const builtLines = builtSums.trim().split('\n');
    const pinnedLines = pinnedSums.trim().split('\n');

    const builtMap = new Map<string, string>();
    const pinnedMap = new Map<string, string>();

    for (const line of builtLines) {
      const [hash, ...pathParts] = line.split(/\s+/);
      const path = pathParts.join(' ');
      builtMap.set(path, hash);
    }

    for (const line of pinnedLines) {
      const [hash, ...pathParts] = line.split(/\s+/);
      const path = pathParts.join(' ');
      pinnedMap.set(path, hash);
    }

    // Check for differences
    const differences: string[] = [];
    const allPaths = new Set([...builtMap.keys(), ...pinnedMap.keys()]);

    for (const path of Array.from(allPaths).sort()) {
      const builtHash = builtMap.get(path);
      const pinnedHash = pinnedMap.get(path);

      if (!builtHash && pinnedHash) {
        differences.push(`  ${path}: missing in built (pinned: ${pinnedHash})`);
      } else if (builtHash && !pinnedHash) {
        differences.push(`  ${path}: missing in pin (built: ${builtHash})`);
      } else if (builtHash !== pinnedHash) {
        differences.push(`  ${path}:\n    pinned: ${pinnedHash}\n    built:  ${builtHash}`);
      }
    }

    if (differences.length > 0) {
      throw new Error(
        'SHA256SUMS does not match shared.sha256:\n' + differences.join('\n')
      );
    }

    expect(builtSums).toBe(pinnedSums);
  });

  test('the sums cover every shared file', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'tokens-coverage-'));

    execSync(`node "${buildScript}" --out "${tmpDir}"`, {
      cwd: __dirname,
      encoding: 'utf-8',
    });

    const sumsContent = readFileSync(join(tmpDir, 'SHA256SUMS'), 'utf-8');
    const sumsPaths = new Set(
      sumsContent.trim().split('\n').map(line => {
        const [, ...pathParts] = line.split(/\s+/);
        return pathParts.join(' ');
      })
    );

    // Recursively list all files under tmpDir
    function listFiles(dir: string, base = ''): string[] {
      const files: string[] = [];
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const relPath = base ? `${base}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          files.push(...listFiles(join(dir, entry.name), relPath));
        } else {
          files.push(relPath);
        }
      }
      return files;
    }

    const allFiles = listFiles(tmpDir).filter(f => f !== 'SHA256SUMS' && f !== 'theme.css');

    for (const file of allFiles) {
      expect(sumsPaths.has(file), `${file} should be in SHA256SUMS`).toBe(true);
    }

    for (const sumPath of sumsPaths) {
      expect(allFiles.includes(sumPath), `${sumPath} in SHA256SUMS should exist as a file`).toBe(true);
    }
  });

  test('a token change moves the pin', () => {
    // Create a temp copy of tokens.ts with a changed accent color
    const tmpDir = mkdtempSync(join(tmpdir(), 'tokens-change-'));
    const tokensFile = join(__dirname, 'tokens.ts');
    const tmpTokensFile = join(tmpDir, 'tokens.ts');

    let tokensContent = readFileSync(tokensFile, 'utf-8');
    // Change dark accent from teal to blue
    tokensContent = tokensContent.replace(
      "accent: '#14b8a6'",
      "accent: '#3b82f6'"
    );
    writeFileSync(tmpTokensFile, tokensContent);

    const outDir = mkdtempSync(join(tmpdir(), 'tokens-out-'));

    try {
      execSync(`node "${buildScript}" --out "${outDir}"`, {
        cwd: __dirname,
        env: { ...process.env, TOKENS_FILE: tmpTokensFile },
        encoding: 'utf-8',
      });
    } catch (err: any) {
      // We expect this to fail with a mismatch error
      expect(err.message).toContain('portcullis-tokens.css');
      expect(err.message).toMatch(/pinned:.*[0-9a-f]{64}/);
      expect(err.message).toMatch(/built:.*[0-9a-f]{64}/);
      return;
    }

    throw new Error('Expected build to fail with token change, but it succeeded');
  });
});
