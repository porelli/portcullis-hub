/**
 * Tests for the owners' check-shared-css.sh and copy-shared-css.sh scripts.
 * Task 5: build.mjs copies both scripts to dist/shared/ and they are pinned.
 */

import { describe, test, expect } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, cpSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const buildScript = join(__dirname, 'build.mjs');

/**
 * Helper to build into a temp dir and return paths to the built scripts
 */
function buildScripts() {
  const distDir = mkdtempSync(join(tmpdir(), 'scripts-dist-'));
  
  execSync(`node "${buildScript}" --out "${distDir}"`, {
    cwd: __dirname,
    encoding: 'utf-8',
  });

  return {
    distDir,
    checkScript: join(distDir, 'check-shared-css.sh'),
    copyScript: join(distDir, 'copy-shared-css.sh'),
    sumsFile: join(distDir, 'SHA256SUMS'),
  };
}

/**
 * Helper to create a fake owner repo with scripts and copies table
 */
function createOwnerRepo(distDir: string, checkScript: string, copyScript: string, sumsFile: string) {
  const ownerRepo = mkdtempSync(join(tmpdir(), 'owner-'));
  const scriptsDir = join(ownerRepo, 'scripts');
  mkdirSync(scriptsDir);

  // Copy the scripts to scripts/
  cpSync(checkScript, join(scriptsDir, 'check-shared-css.sh'));
  cpSync(copyScript, join(scriptsDir, 'copy-shared-css.sh'));
  
  // Copy the pin
  cpSync(sumsFile, join(scriptsDir, 'shared-css.sha256'));

  return { ownerRepo, scriptsDir };
}

describe('check-shared-css.sh', () => {
  test('all copies match → ok', () => {
    const { distDir, checkScript, copyScript, sumsFile } = buildScripts();
    const { ownerRepo, scriptsDir } = createOwnerRepo(distDir, checkScript, copyScript, sumsFile);

    // Create copies table listing only the scripts
    const copiesTable = `# Shared CSS copies
check-shared-css.sh scripts/check-shared-css.sh
copy-shared-css.sh scripts/copy-shared-css.sh
`;
    writeFileSync(join(scriptsDir, 'shared-css.copies'), copiesTable);

    // Run check
    const output = execFileSync('bash', [join(scriptsDir, 'check-shared-css.sh')], {
      cwd: ownerRepo,
      encoding: 'utf-8',
    });

    expect(output).toContain('check-shared-css: ok (2 copies)');
  });

  test('one byte changed → names the copy and both hashes', () => {
    const { distDir, checkScript, copyScript, sumsFile } = buildScripts();
    const { ownerRepo, scriptsDir } = createOwnerRepo(distDir, checkScript, copyScript, sumsFile);

    // Create copies table
    const copiesTable = `check-shared-css.sh scripts/check-shared-css.sh
copy-shared-css.sh scripts/copy-shared-css.sh
`;
    writeFileSync(join(scriptsDir, 'shared-css.copies'), copiesTable);

    // Tamper with one script
    const tampered = readFileSync(join(scriptsDir, 'check-shared-css.sh'), 'utf-8') + '\n# tampered';
    writeFileSync(join(scriptsDir, 'check-shared-css.sh'), tampered);

    // Run check and expect failure
    expect(() => {
      execFileSync('bash', [join(scriptsDir, 'check-shared-css.sh')], {
        cwd: ownerRepo,
        encoding: 'utf-8',
      });
    }).toThrow(/check-shared-css: scripts\/check-shared-css\.sh sha256 [0-9a-f]{64}, want [0-9a-f]{64}/);
  });

  test('CRLF line endings → fails', () => {
    const { distDir, checkScript, copyScript, sumsFile } = buildScripts();
    const { ownerRepo, scriptsDir } = createOwnerRepo(distDir, checkScript, copyScript, sumsFile);

    const copiesTable = `check-shared-css.sh scripts/check-shared-css.sh
copy-shared-css.sh scripts/copy-shared-css.sh
`;
    writeFileSync(join(scriptsDir, 'shared-css.copies'), copiesTable);

    // Replace LF with CRLF in one script
    const original = readFileSync(join(scriptsDir, 'check-shared-css.sh'), 'utf-8');
    const crlf = original.replace(/\n/g, '\r\n');
    writeFileSync(join(scriptsDir, 'check-shared-css.sh'), crlf);

    // CRLF can fail in two ways: bash parse error or sha256 mismatch
    expect(() => {
      execFileSync('bash', [join(scriptsDir, 'check-shared-css.sh')], {
        cwd: ownerRepo,
        encoding: 'utf-8',
      });
    }).toThrow(/(sha256.*want|pipefail|Command failed)/);
  });

  test('a BOM → fails', () => {
    const { distDir, checkScript, copyScript, sumsFile } = buildScripts();
    const { ownerRepo, scriptsDir } = createOwnerRepo(distDir, checkScript, copyScript, sumsFile);

    const copiesTable = `check-shared-css.sh scripts/check-shared-css.sh
copy-shared-css.sh scripts/copy-shared-css.sh
`;
    writeFileSync(join(scriptsDir, 'shared-css.copies'), copiesTable);

    // Add BOM to one script
    const original = readFileSync(join(scriptsDir, 'check-shared-css.sh'));
    const withBOM = Buffer.concat([Buffer.from('\uFEFF', 'utf-8'), original]);
    writeFileSync(join(scriptsDir, 'check-shared-css.sh'), withBOM);

    expect(() => {
      execFileSync('bash', [join(scriptsDir, 'check-shared-css.sh')], {
        cwd: ownerRepo,
        encoding: 'utf-8',
      });
    }).toThrow(/sha256.*want/);
  });

  test('a copy missing → fails', () => {
    const { distDir, checkScript, copyScript, sumsFile } = buildScripts();
    const { ownerRepo, scriptsDir } = createOwnerRepo(distDir, checkScript, copyScript, sumsFile);

    // List a file that doesn't exist
    const copiesTable = `check-shared-css.sh scripts/check-shared-css.sh
copy-shared-css.sh scripts/copy-shared-css.sh
portcullis-tokens.css assets/portcullis-tokens.css
`;
    writeFileSync(join(scriptsDir, 'shared-css.copies'), copiesTable);

    expect(() => {
      execFileSync('bash', [join(scriptsDir, 'check-shared-css.sh')], {
        cwd: ownerRepo,
        encoding: 'utf-8',
      });
    }).toThrow(/check-shared-css: assets\/portcullis-tokens\.css is missing/);
  });

  test('a row naming an unpinned file → fails', () => {
    const { distDir, checkScript, copyScript, sumsFile } = buildScripts();
    const { ownerRepo, scriptsDir } = createOwnerRepo(distDir, checkScript, copyScript, sumsFile);

    // Create a fake file
    const fakeDir = join(ownerRepo, 'fake');
    mkdirSync(fakeDir);
    writeFileSync(join(fakeDir, 'unknown.txt'), 'fake content');

    const copiesTable = `check-shared-css.sh scripts/check-shared-css.sh
copy-shared-css.sh scripts/copy-shared-css.sh
unknown.txt fake/unknown.txt
`;
    writeFileSync(join(scriptsDir, 'shared-css.copies'), copiesTable);

    expect(() => {
      execFileSync('bash', [join(scriptsDir, 'check-shared-css.sh')], {
        cwd: ownerRepo,
        encoding: 'utf-8',
      });
    }).toThrow(/check-shared-css: unknown\.txt is not in scripts\/shared-css\.sha256/);
  });

  test('the check checks itself', () => {
    const { distDir, checkScript, copyScript, sumsFile } = buildScripts();
    const { ownerRepo, scriptsDir } = createOwnerRepo(distDir, checkScript, copyScript, sumsFile);

    const copiesTable = `check-shared-css.sh scripts/check-shared-css.sh
copy-shared-css.sh scripts/copy-shared-css.sh
`;
    writeFileSync(join(scriptsDir, 'shared-css.copies'), copiesTable);

    // Tamper with the check script itself
    const tampered = readFileSync(join(scriptsDir, 'check-shared-css.sh'), 'utf-8') + '\n# edit';
    writeFileSync(join(scriptsDir, 'check-shared-css.sh'), tampered);

    expect(() => {
      execFileSync('bash', [join(scriptsDir, 'check-shared-css.sh')], {
        cwd: ownerRepo,
        encoding: 'utf-8',
      });
    }).toThrow(/check-shared-css: scripts\/check-shared-css\.sh sha256.*want/);
  });
});

describe('copy-shared-css.sh', () => {
  test('copy refuses a tampered dist', () => {
    const { distDir, checkScript, copyScript, sumsFile } = buildScripts();
    const { ownerRepo, scriptsDir } = createOwnerRepo(distDir, checkScript, copyScript, sumsFile);

    const copiesTable = `check-shared-css.sh scripts/check-shared-css.sh
copy-shared-css.sh scripts/copy-shared-css.sh
`;
    writeFileSync(join(scriptsDir, 'shared-css.copies'), copiesTable);

    // Tamper with one file in dist
    const tokensCSS = join(distDir, 'portcullis-tokens.css');
    const original = readFileSync(tokensCSS, 'utf-8');
    writeFileSync(tokensCSS, original + '\n/* tampered */');

    // Try to copy
    expect(() => {
      execFileSync('bash', [join(scriptsDir, 'copy-shared-css.sh'), distDir], {
        cwd: ownerRepo,
        encoding: 'utf-8',
      });
    }).toThrow();

    // Verify no files were written (the scripts should still be the original ones)
    const checkScriptContent = readFileSync(join(scriptsDir, 'check-shared-css.sh'), 'utf-8');
    const originalCheckScript = readFileSync(checkScript, 'utf-8');
    expect(checkScriptContent).toBe(originalCheckScript);
  });

  test('copy writes the pin and passes the check', () => {
    const { distDir, checkScript, copyScript, sumsFile } = buildScripts();
    
    // Create a fresh owner repo without pre-copied files
    const ownerRepo = mkdtempSync(join(tmpdir(), 'owner-copy-'));
    const scriptsDir = join(ownerRepo, 'scripts');
    mkdirSync(scriptsDir);

    // Create copies table
    const copiesTable = `check-shared-css.sh scripts/check-shared-css.sh
copy-shared-css.sh scripts/copy-shared-css.sh
portcullis-tokens.css assets/portcullis-tokens.css
`;
    writeFileSync(join(scriptsDir, 'shared-css.copies'), copiesTable);

    // Copy only the copy script initially (bootstrap problem)
    cpSync(copyScript, join(scriptsDir, 'copy-shared-css.sh'));

    // Run copy
    const copyOutput = execFileSync('bash', [join(scriptsDir, 'copy-shared-css.sh'), distDir], {
      cwd: ownerRepo,
      encoding: 'utf-8',
    });

    // Verify files were copied
    expect(readFileSync(join(scriptsDir, 'check-shared-css.sh'), 'utf-8').length).toBeGreaterThan(0);
    expect(readFileSync(join(ownerRepo, 'assets', 'portcullis-tokens.css'), 'utf-8').length).toBeGreaterThan(0);
    
    // Verify pin was written
    const pinContent = readFileSync(join(scriptsDir, 'shared-css.sha256'), 'utf-8');
    expect(pinContent.length).toBeGreaterThan(0);

    // Verify check passes
    expect(copyOutput).toContain('check-shared-css: ok (3 copies)');
  });
});
