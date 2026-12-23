/**
 * Tests for the owners' check-shared-css.sh and copy-shared-css.sh scripts.
 * Task 5: build.mjs copies both scripts to dist/shared/ and they are pinned.
 */

import { describe, test, expect } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, cpSync, existsSync } from 'node:fs';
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
function createOwnerRepo(checkScript: string, copyScript: string, sumsFile: string) {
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
    const { ownerRepo, scriptsDir } = createOwnerRepo(checkScript, copyScript, sumsFile);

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
    const { ownerRepo, scriptsDir } = createOwnerRepo(checkScript, copyScript, sumsFile);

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
    const { ownerRepo, scriptsDir } = createOwnerRepo(checkScript, copyScript, sumsFile);

    // Copy portcullis-base.css to the owner repo
    const assetsDir = join(ownerRepo, 'assets');
    mkdirSync(assetsDir);
    cpSync(join(distDir, 'portcullis-base.css'), join(assetsDir, 'portcullis-base.css'));

    const copiesTable = `check-shared-css.sh scripts/check-shared-css.sh
copy-shared-css.sh scripts/copy-shared-css.sh
portcullis-base.css assets/portcullis-base.css
`;
    writeFileSync(join(scriptsDir, 'shared-css.copies'), copiesTable);

    // Replace LF with CRLF in the CSS file
    const original = readFileSync(join(assetsDir, 'portcullis-base.css'), 'utf-8');
    const crlf = original.replace(/\n/g, '\r\n');
    writeFileSync(join(assetsDir, 'portcullis-base.css'), crlf);

    // Should fail with exact sha256 mismatch message
    try {
      execFileSync('bash', [join(scriptsDir, 'check-shared-css.sh')], {
        cwd: ownerRepo,
        encoding: 'utf-8',
      });
      throw new Error('Expected check to fail');
    } catch (err: any) {
      expect(err.message).toMatch(/assets\/portcullis-base\.css sha256 [0-9a-f]{64}, want [0-9a-f]{64} \(portcullis-base\.css\)/);
    }
  });

  test('a BOM → fails', () => {
    const { distDir, checkScript, copyScript, sumsFile } = buildScripts();
    const { ownerRepo, scriptsDir } = createOwnerRepo(checkScript, copyScript, sumsFile);

    // Copy portcullis-base.css to the owner repo
    const assetsDir = join(ownerRepo, 'assets');
    mkdirSync(assetsDir);
    cpSync(join(distDir, 'portcullis-base.css'), join(assetsDir, 'portcullis-base.css'));

    const copiesTable = `check-shared-css.sh scripts/check-shared-css.sh
copy-shared-css.sh scripts/copy-shared-css.sh
portcullis-base.css assets/portcullis-base.css
`;
    writeFileSync(join(scriptsDir, 'shared-css.copies'), copiesTable);

    // Add BOM to the CSS file
    const original = readFileSync(join(assetsDir, 'portcullis-base.css'));
    const withBOM = Buffer.concat([Buffer.from('\uFEFF', 'utf-8'), original]);
    writeFileSync(join(assetsDir, 'portcullis-base.css'), withBOM);

    try {
      execFileSync('bash', [join(scriptsDir, 'check-shared-css.sh')], {
        cwd: ownerRepo,
        encoding: 'utf-8',
      });
      throw new Error('Expected check to fail');
    } catch (err: any) {
      expect(err.message).toMatch(/assets\/portcullis-base\.css sha256 [0-9a-f]{64}, want [0-9a-f]{64} \(portcullis-base\.css\)/);
    }
  });

  test('unterminated last line with tampered data → fails', () => {
    const { distDir, checkScript, copyScript, sumsFile } = buildScripts();
    const { ownerRepo, scriptsDir } = createOwnerRepo(checkScript, copyScript, sumsFile);

    // Copy portcullis-base.css to the owner repo
    const assetsDir = join(ownerRepo, 'assets');
    mkdirSync(assetsDir);
    cpSync(join(distDir, 'portcullis-base.css'), join(assetsDir, 'portcullis-base.css'));

    // Create copies table with no final newline
    const copiesTable = `check-shared-css.sh scripts/check-shared-css.sh
copy-shared-css.sh scripts/copy-shared-css.sh
portcullis-base.css assets/portcullis-base.css`;  // No trailing \n
    writeFileSync(join(scriptsDir, 'shared-css.copies'), copiesTable);

    // Tamper with the CSS file
    const tampered = readFileSync(join(assetsDir, 'portcullis-base.css'), 'utf-8') + '\n/* tampered */';
    writeFileSync(join(assetsDir, 'portcullis-base.css'), tampered);

    try {
      execFileSync('bash', [join(scriptsDir, 'check-shared-css.sh')], {
        cwd: ownerRepo,
        encoding: 'utf-8',
      });
      throw new Error('Expected check to fail');
    } catch (err: any) {
      expect(err.message).toMatch(/assets\/portcullis-base\.css sha256 [0-9a-f]{64}, want [0-9a-f]{64} \(portcullis-base\.css\)/);
    }
  });

  test('a copy missing → fails', () => {
    const { distDir, checkScript, copyScript, sumsFile } = buildScripts();
    const { ownerRepo, scriptsDir } = createOwnerRepo(checkScript, copyScript, sumsFile);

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
    const { ownerRepo, scriptsDir } = createOwnerRepo(checkScript, copyScript, sumsFile);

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

  test('bad row (3+ fields) → fails', () => {
    const { distDir, checkScript, copyScript, sumsFile } = buildScripts();
    const { ownerRepo, scriptsDir } = createOwnerRepo(checkScript, copyScript, sumsFile);

    const copiesTable = `check-shared-css.sh scripts/check-shared-css.sh
copy-shared-css.sh scripts/copy-shared-css.sh extra field
`;
    writeFileSync(join(scriptsDir, 'shared-css.copies'), copiesTable);

    expect(() => {
      execFileSync('bash', [join(scriptsDir, 'check-shared-css.sh')], {
        cwd: ownerRepo,
        encoding: 'utf-8',
      });
    }).toThrow(/check-shared-css: bad row \(not two fields\)/);
  });

  test('missing pin file → fails', () => {
    const { distDir, checkScript, copyScript, sumsFile } = buildScripts();
    const { ownerRepo, scriptsDir } = createOwnerRepo(checkScript, copyScript, sumsFile);

    const copiesTable = `check-shared-css.sh scripts/check-shared-css.sh
`;
    writeFileSync(join(scriptsDir, 'shared-css.copies'), copiesTable);

    // Remove the pin file
    execFileSync('rm', [join(scriptsDir, 'shared-css.sha256')]);

    expect(() => {
      execFileSync('bash', [join(scriptsDir, 'check-shared-css.sh')], {
        cwd: ownerRepo,
        encoding: 'utf-8',
      });
    }).toThrow(/check-shared-css: scripts\/shared-css\.sha256 is missing/);
  });

  test('missing copies file → fails', () => {
    const { distDir, checkScript, copyScript, sumsFile } = buildScripts();
    const { ownerRepo, scriptsDir } = createOwnerRepo(checkScript, copyScript, sumsFile);

    // Don't create copies table

    expect(() => {
      execFileSync('bash', [join(scriptsDir, 'check-shared-css.sh')], {
        cwd: ownerRepo,
        encoding: 'utf-8',
      });
    }).toThrow(/check-shared-css: scripts\/shared-css\.copies is missing/);
  });

  test('a table with no rows → fails', () => {
    const { checkScript, copyScript, sumsFile } = buildScripts();
    const { ownerRepo, scriptsDir } = createOwnerRepo(checkScript, copyScript, sumsFile);

    writeFileSync(join(scriptsDir, 'shared-css.copies'), '# Shared CSS copies\n\n  # nothing yet\n');

    expect(() => {
      execFileSync('bash', [join(scriptsDir, 'check-shared-css.sh')], {
        cwd: ownerRepo,
        encoding: 'utf-8',
        stdio: 'pipe',
      });
    }).toThrow(/check-shared-css: scripts\/shared-css\.copies has no rows/);
  });

  test('a table without the check-shared-css.sh row → fails', () => {
    const { checkScript, copyScript, sumsFile } = buildScripts();
    const { ownerRepo, scriptsDir } = createOwnerRepo(checkScript, copyScript, sumsFile);

    writeFileSync(join(scriptsDir, 'shared-css.copies'), 'copy-shared-css.sh scripts/copy-shared-css.sh\n');

    expect(() => {
      execFileSync('bash', [join(scriptsDir, 'check-shared-css.sh')], {
        cwd: ownerRepo,
        encoding: 'utf-8',
        stdio: 'pipe',
      });
    }).toThrow(/check-shared-css: scripts\/shared-css\.copies lacks the row: check-shared-css\.sh scripts\/check-shared-css\.sh/);
  });

  test('the check checks itself', () => {
    const { distDir, checkScript, copyScript, sumsFile } = buildScripts();
    const { ownerRepo, scriptsDir } = createOwnerRepo(checkScript, copyScript, sumsFile);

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
  test('copy refuses a tampered dist and writes nothing', () => {
    const { distDir, checkScript, copyScript, sumsFile } = buildScripts();
    const { ownerRepo, scriptsDir } = createOwnerRepo(checkScript, copyScript, sumsFile);

    const copiesTable = `check-shared-css.sh scripts/check-shared-css.sh
copy-shared-css.sh scripts/copy-shared-css.sh
portcullis-tokens.css assets/portcullis-tokens.css
`;
    writeFileSync(join(scriptsDir, 'shared-css.copies'), copiesTable);

    // Tamper with one file in dist
    const tokensCSS = join(distDir, 'portcullis-tokens.css');
    const original = readFileSync(tokensCSS, 'utf-8');
    writeFileSync(tokensCSS, original + '\n/* tampered */');

    // Remember original pin
    const originalPin = readFileSync(join(scriptsDir, 'shared-css.sha256'), 'utf-8');

    // Try to copy
    try {
      execFileSync('bash', [join(scriptsDir, 'copy-shared-css.sh'), distDir], {
        cwd: ownerRepo,
        encoding: 'utf-8',
      });
      throw new Error('Expected copy to fail');
    } catch (err: any) {
      expect(err.message).toMatch(/portcullis-tokens\.css sha256.*want/);
    }

    // Verify no files were written
    // The pin should be unchanged
    const currentPin = readFileSync(join(scriptsDir, 'shared-css.sha256'), 'utf-8');
    expect(currentPin).toBe(originalPin);

    // The assets dir should not exist
    expect(existsSync(join(ownerRepo, 'assets'))).toBe(false);
  });

  test('copy refuses unknown row in copies table and writes nothing', () => {
    const { distDir, checkScript, copyScript, sumsFile } = buildScripts();
    const { ownerRepo, scriptsDir } = createOwnerRepo(checkScript, copyScript, sumsFile);

    const copiesTable = `check-shared-css.sh scripts/check-shared-css.sh
copy-shared-css.sh scripts/copy-shared-css.sh
unknown.txt assets/unknown.txt
`;
    writeFileSync(join(scriptsDir, 'shared-css.copies'), copiesTable);

    // Remember original pin
    const originalPin = readFileSync(join(scriptsDir, 'shared-css.sha256'), 'utf-8');

    // Try to copy
    try {
      execFileSync('bash', [join(scriptsDir, 'copy-shared-css.sh'), distDir], {
        cwd: ownerRepo,
        encoding: 'utf-8',
      });
      throw new Error('Expected copy to fail');
    } catch (err: any) {
      expect(err.message).toMatch(/unknown\.txt in copies table but not in.*SHA256SUMS/);
    }

    // Verify no files were written
    const currentPin = readFileSync(join(scriptsDir, 'shared-css.sha256'), 'utf-8');
    expect(currentPin).toBe(originalPin);
    expect(existsSync(join(ownerRepo, 'assets'))).toBe(false);
  });

  test('copy refuses bad row (3+ fields) and writes nothing', () => {
    const { distDir, checkScript, copyScript, sumsFile } = buildScripts();
    const { ownerRepo, scriptsDir } = createOwnerRepo(checkScript, copyScript, sumsFile);

    const copiesTable = `check-shared-css.sh scripts/check-shared-css.sh
copy-shared-css.sh scripts/copy-shared-css.sh extra field
`;
    writeFileSync(join(scriptsDir, 'shared-css.copies'), copiesTable);

    const originalPin = readFileSync(join(scriptsDir, 'shared-css.sha256'), 'utf-8');

    expect(() => {
      execFileSync('bash', [join(scriptsDir, 'copy-shared-css.sh'), distDir], {
        cwd: ownerRepo,
        encoding: 'utf-8',
      });
    }).toThrow(/bad row \(not two fields\)/);

    const currentPin = readFileSync(join(scriptsDir, 'shared-css.sha256'), 'utf-8');
    expect(currentPin).toBe(originalPin);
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

  test('an older owner copy of copy-shared-css.sh replaces itself and still finishes', () => {
    // The copies table lists copy-shared-css.sh itself, so the copy replaces
    // the running script. An owner copy of another length (here a 200-byte
    // comment header) once made bash read the new bytes at the old offset
    // and exit 0 half-way, without the pin or the check.
    const { distDir, copyScript, sumsFile } = buildScripts();
    const ownerRepo = mkdtempSync(join(tmpdir(), 'owner-self-'));
    const scriptsDir = join(ownerRepo, 'scripts');
    mkdirSync(scriptsDir);

    writeFileSync(join(scriptsDir, 'shared-css.copies'), `check-shared-css.sh scripts/check-shared-css.sh
copy-shared-css.sh scripts/copy-shared-css.sh
portcullis-tokens.css assets/portcullis-tokens.css
`);
    const dist = readFileSync(copyScript, 'utf-8');
    const header = `# ${'older owner copy '.repeat(11)}\n`.padEnd(200, '#');
    const [shebang, ...rest] = dist.split('\n');
    const older = [shebang, header, ...rest].join('\n');
    expect(older.length - dist.length).toBe(201);
    writeFileSync(join(scriptsDir, 'copy-shared-css.sh'), older);

    const out = execFileSync('bash', [join(scriptsDir, 'copy-shared-css.sh'), distDir], {
      cwd: ownerRepo,
      encoding: 'utf-8',
    });

    expect(out).toContain('copy-shared-css: writing scripts/shared-css.sha256...');
    expect(out).toContain('check-shared-css: ok (3 copies)');
    expect(readFileSync(join(scriptsDir, 'shared-css.sha256'), 'utf-8')).toBe(readFileSync(sumsFile, 'utf-8'));
    expect(readFileSync(join(scriptsDir, 'copy-shared-css.sh'), 'utf-8')).toBe(dist);
  });
});
