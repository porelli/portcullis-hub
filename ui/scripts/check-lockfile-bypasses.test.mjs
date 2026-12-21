/**
 * Test cases for lockfile check bypasses.
 *
 * These tests verify that the lockfile checker catches:
 * 1. npm: aliases
 * 2. dist-tags like "latest"
 * 3. x-ranges like "1.x", "1.2.x"
 * 4. Nested node_modules entries without integrity
 * 5. Links to undeclared workspace folders
 */

import { describe, it, expect } from 'vitest';
import { writeFileSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const testDir = join(__dirname, '.test-bypasses');

function runCheck(packageJson, lockfile) {
  // Clean up any existing test dir
  try {
    rmSync(testDir, { recursive: true, force: true });
  } catch {}

  // Create test structure
  mkdirSync(testDir, { recursive: true });
  mkdirSync(join(testDir, 'apps/hub'), { recursive: true });
  mkdirSync(join(testDir, 'packages/api'), { recursive: true });

  writeFileSync(join(testDir, 'package.json'), JSON.stringify(packageJson, null, 2));
  writeFileSync(join(testDir, 'package-lock.json'), JSON.stringify(lockfile, null, 2));
  writeFileSync(join(testDir, 'apps/hub/package.json'), JSON.stringify({ name: '@portcullis/hub' }, null, 2));
  writeFileSync(join(testDir, 'packages/api/package.json'), JSON.stringify({ name: '@portcullis/api' }, null, 2));

  // Copy the check script
  const checkScript = readFileSync(join(__dirname, 'check-lockfile.mjs'), 'utf8');
  const modifiedScript = checkScript.replace(
    'const uiDir = join(__dirname, \'..\');',
    `const uiDir = '${testDir}';`
  );
  writeFileSync(join(testDir, 'check.mjs'), modifiedScript);

  // Run the check
  try {
    execSync('node check.mjs', { cwd: testDir, encoding: 'utf8', stdio: 'pipe' });
    return { passed: true };
  } catch (err) {
    return { passed: false, stderr: err.stderr };
  } finally {
    // Clean up
    try {
      rmSync(testDir, { recursive: true, force: true });
    } catch {}
  }
}

describe('Lockfile check bypasses', () => {
  it('rejects npm: alias', () => {
    const pkg = {
      name: 'test',
      workspaces: ['apps/*', 'packages/*'],
      dependencies: {
        'my-pkg': 'npm:other-pkg@1.0.0'
      }
    };
    const lock = {
      lockfileVersion: 3,
      packages: {
        '': {},
        'apps/hub': { link: true, resolved: 'apps/hub' },
        'packages/api': { link: true, resolved: 'packages/api' }
      }
    };

    const result = runCheck(pkg, lock);
    expect(result.passed).toBe(false);
    expect(result.stderr).toContain('npm:other-pkg@1.0.0');
  });

  it('rejects dist-tag like "latest"', () => {
    const pkg = {
      name: 'test',
      workspaces: ['apps/*', 'packages/*'],
      devDependencies: {
        'some-pkg': 'latest'
      }
    };
    const lock = {
      lockfileVersion: 3,
      packages: {
        '': {},
        'apps/hub': { link: true, resolved: 'apps/hub' },
        'packages/api': { link: true, resolved: 'packages/api' }
      }
    };

    const result = runCheck(pkg, lock);
    expect(result.passed).toBe(false);
    expect(result.stderr).toContain('latest');
  });

  it('rejects x-range like "1.x"', () => {
    const pkg = {
      name: 'test',
      workspaces: ['apps/*', 'packages/*'],
      dependencies: {
        'x-pkg': '1.x'
      }
    };
    const lock = {
      lockfileVersion: 3,
      packages: {
        '': {},
        'apps/hub': { link: true, resolved: 'apps/hub' },
        'packages/api': { link: true, resolved: 'packages/api' }
      }
    };

    const result = runCheck(pkg, lock);
    expect(result.passed).toBe(false);
    expect(result.stderr).toContain('1.x');
  });

  it('rejects >= comparator', () => {
    const pkg = {
      name: 'test',
      workspaces: ['apps/*', 'packages/*'],
      dependencies: {
        'comp-pkg': '>=1.0.0'
      }
    };
    const lock = {
      lockfileVersion: 3,
      packages: {
        '': {},
        'apps/hub': { link: true, resolved: 'apps/hub' },
        'packages/api': { link: true, resolved: 'packages/api' }
      }
    };

    const result = runCheck(pkg, lock);
    expect(result.passed).toBe(false);
    expect(result.stderr).toContain('>=1.0.0');
  });

  it('rejects github: shorthand', () => {
    const pkg = {
      name: 'test',
      workspaces: ['apps/*', 'packages/*'],
      dependencies: {
        'gh-pkg': 'github:user/repo'
      }
    };
    const lock = {
      lockfileVersion: 3,
      packages: {
        '': {},
        'apps/hub': { link: true, resolved: 'apps/hub' },
        'packages/api': { link: true, resolved: 'packages/api' }
      }
    };

    const result = runCheck(pkg, lock);
    expect(result.passed).toBe(false);
    expect(result.stderr).toContain('github:user/repo');
  });

  it('rejects nested node_modules without integrity', () => {
    const pkg = {
      name: 'test',
      workspaces: ['apps/*', 'packages/*'],
      dependencies: {}
    };
    const lock = {
      lockfileVersion: 3,
      packages: {
        '': {},
        'apps/hub': { link: true, resolved: 'apps/hub' },
        'packages/api': { link: true, resolved: 'packages/api' },
        'apps/hub/node_modules/evil-pkg': {
          version: '1.0.0',
          resolved: 'https://registry.npmjs.org/evil-pkg/-/evil-pkg-1.0.0.tgz'
          // Missing integrity!
        }
      }
    };

    const result = runCheck(pkg, lock);
    expect(result.passed).toBe(false);
    expect(result.stderr).toContain('apps/hub/node_modules/evil-pkg');
    expect(result.stderr).toContain('missing integrity');
  });

  it('rejects link to undeclared folder', () => {
    const pkg = {
      name: 'test',
      workspaces: ['apps/*', 'packages/*'],
      dependencies: {}
    };
    const lock = {
      lockfileVersion: 3,
      packages: {
        '': {},
        'apps/hub': { link: true, resolved: 'apps/hub' },
        'packages/api': { link: true, resolved: 'packages/api' },
        'node_modules/@portcullis/fake': {
          link: true,
          resolved: 'libs/fake' // Not a declared workspace
        }
      }
    };

    const result = runCheck(pkg, lock);
    expect(result.passed).toBe(false);
    expect(result.stderr).toContain('node_modules/@portcullis/fake');
    expect(result.stderr).toContain('libs/fake');
    expect(result.stderr).toContain('not a declared workspace');
  });

  it('accepts strict semver versions', () => {
    const pkg = {
      name: 'test',
      workspaces: ['apps/*', 'packages/*'],
      dependencies: {
        'pkg1': '1.0.0',
        'pkg2': '2.3.4',
        'pkg3': '1.0.0-beta.1',
        'pkg4': '1.0.0+build.123'
      },
      devDependencies: {
        'typescript': '6.0.3'
      },
      overrides: {
        'openapi-typescript': {
          'typescript': '$typescript'
        }
      }
    };
    const lock = {
      lockfileVersion: 3,
      packages: {
        '': {},
        'apps/hub': { link: true, resolved: 'apps/hub' },
        'packages/api': { link: true, resolved: 'packages/api' },
        'node_modules/pkg1': {
          version: '1.0.0',
          resolved: 'https://registry.npmjs.org/pkg1/-/pkg1-1.0.0.tgz',
          integrity: 'sha512-abc123'
        }
      }
    };

    const result = runCheck(pkg, lock);
    if (!result.passed) {
      console.error('Check failed:', result.stderr);
    }
    expect(result.passed).toBe(true);
  });
});
