/**
 * Bypass tests for scripts/check-lockfile.mjs.
 *
 * Each test builds a scratch ui/ tree (package.json, package-lock.json and
 * workspace package.json files) in its own temp dir under the OS temp dir and
 * runs the real script on it: `node check-lockfile.mjs <dir>`.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const script = join(__dirname, 'check-lockfile.mjs');

// A well-formed sha512 integrity (64 bytes, base64).
const SHA512 = `sha512-${Buffer.alloc(64, 7).toString('base64')}`;

const tempDirs = [];

afterEach(() => {
  while (tempDirs.length) {
    rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

function basePkg(extra = {}) {
  return { name: 'test', workspaces: ['apps/*', 'packages/*'], ...extra };
}

function baseLock(extraPackages = {}, extra = {}) {
  return {
    name: 'test',
    lockfileVersion: 3,
    requires: true,
    packages: {
      '': { name: 'test' },
      'apps/hub': { name: '@portcullis/hub' },
      'packages/api': { name: '@portcullis/api' },
      'node_modules/@portcullis/hub': { link: true, resolved: 'apps/hub' },
      'node_modules/@portcullis/api': { link: true, resolved: 'packages/api' },
      'node_modules/pkg1': {
        version: '1.0.0',
        resolved: 'https://registry.npmjs.org/pkg1/-/pkg1-1.0.0.tgz',
        integrity: SHA512,
      },
      ...extraPackages,
    },
    ...extra,
  };
}

/**
 * Run the check on a scratch tree.
 * `workspaces` maps a folder to its package.json (default: apps/hub and packages/api).
 */
function runCheck(packageJson, lockfile, workspaces = {}) {
  // The ui/ tree is one level down, so a "../x" workspace stays in the temp dir.
  const root = mkdtempSync(join(tmpdir(), 'check-lockfile-'));
  tempDirs.push(root);
  const dir = join(root, 'ui');
  mkdirSync(dir);

  const ws = {
    'apps/hub': { name: '@portcullis/hub' },
    'packages/api': { name: '@portcullis/api' },
    ...workspaces,
  };
  for (const [folder, pkg] of Object.entries(ws)) {
    const at = isAbsolute(folder) ? folder : join(dir, folder);
    mkdirSync(at, { recursive: true });
    writeFileSync(join(at, 'package.json'), JSON.stringify(pkg, null, 2));
  }
  writeFileSync(join(dir, 'package.json'), JSON.stringify(packageJson, null, 2));
  writeFileSync(
    join(dir, 'package-lock.json'),
    typeof lockfile === 'string' ? lockfile : JSON.stringify(lockfile, null, 2)
  );

  const r = spawnSync(process.execPath, [script, dir], { encoding: 'utf8' });
  return { passed: r.status === 0, status: r.status, stderr: r.stderr, stdout: r.stdout };
}

function expectRejected(result, ...fragments) {
  expect(result.passed).toBe(false);
  expect(result.status).toBe(1);
  // A clean message, never a crash
  expect(result.stderr).not.toMatch(/TypeError|at .*check-lockfile\.mjs/);
  for (const f of fragments) expect(result.stderr).toContain(f);
}

describe('Lockfile check: baseline', () => {
  it('accepts exact pins, plain peer ranges and the allowed override', () => {
    const pkg = basePkg({
      dependencies: { pkg1: '1.0.0', pkg2: '2.3.4', pkg3: '1.0.0-beta.1', pkg4: '1.0.0+build.123' },
      devDependencies: { typescript: '6.0.3' },
      peerDependencies: { react: '^18.0.0 || ^19.0.0' },
      overrides: { 'openapi-typescript': { typescript: '$typescript' } },
    });
    const result = runCheck(pkg, baseLock(), {
      'packages/api': {
        name: '@portcullis/api',
        peerDependencies: {
          a: '>=1.2.3 <2.0.0',
          b: '1.2.3 - 2.3.4',
          c: '~1.2',
          d: '*',
          e: '1.x',
          f: '^19.0.0-rc.1',
          g: '>= 1.0.0',
        },
      },
    });
    expect(result.stderr).toBe('');
    expect(result.passed).toBe(true);
  });

  it('reads the directory given as the first argument', () => {
    const result = runCheck(basePkg({ dependencies: { pkg1: '^1.0.0' } }), baseLock());
    expectRejected(result, 'dependencies.pkg1');
  });
});

describe('Lockfile check: exact pins (dependencies, devDependencies, optionalDependencies)', () => {
  it.each([
    ['dependencies', 'npm:other-pkg@1.0.0'],
    ['devDependencies', 'latest'],
    ['dependencies', '1.x'],
    ['dependencies', '>=1.0.0'],
    ['dependencies', 'github:user/repo'],
    ['optionalDependencies', '^1.0.0'],
  ])('rejects %s spec "%s"', (depType, spec) => {
    const result = runCheck(basePkg({ [depType]: { 'some-pkg': spec } }), baseLock());
    expectRejected(result, spec);
  });

  it('rejects a non-exact pin in a workspace', () => {
    const result = runCheck(basePkg(), baseLock(), {
      'apps/hub': { name: '@portcullis/hub', dependencies: { next: '~16.0.0' } },
    });
    expectRejected(result, 'apps/hub/package.json', '~16.0.0');
  });
});

describe('Lockfile check: lockfile entries', () => {
  it('rejects nested node_modules without integrity', () => {
    const lock = baseLock({
      'apps/hub/node_modules/evil-pkg': {
        version: '1.0.0',
        resolved: 'https://registry.npmjs.org/evil-pkg/-/evil-pkg-1.0.0.tgz',
      },
    });
    expectRejected(runCheck(basePkg(), lock), 'apps/hub/node_modules/evil-pkg', 'missing integrity');
  });

  it('rejects a link to an undeclared folder', () => {
    const lock = baseLock({ 'node_modules/@portcullis/fake': { link: true, resolved: 'libs/fake' } });
    expectRejected(runCheck(basePkg(), lock), 'node_modules/@portcullis/fake', 'libs/fake', 'not a declared workspace');
  });
});

// N1: the check must not fail open on an old or empty lockfile.
describe('Lockfile check: lockfile format (N1)', () => {
  it('rejects a v1 lockfile with only a dependencies tree', () => {
    const lock = {
      lockfileVersion: 1,
      dependencies: { evil: { version: '1.0.0', resolved: 'http://evil.example/x.tgz' } },
    };
    expectRejected(runCheck(basePkg(), lock), 'lockfileVersion');
  });

  it('rejects lockfileVersion 2', () => {
    expectRejected(runCheck(basePkg(), baseLock({}, { lockfileVersion: 2 })), 'lockfileVersion');
  });

  it('rejects a missing packages section', () => {
    expectRejected(runCheck(basePkg(), { lockfileVersion: 3 }), 'packages');
  });

  it('rejects an empty packages section', () => {
    expectRejected(runCheck(basePkg(), { lockfileVersion: 3, packages: {} }), 'packages');
  });

  it('rejects a v3 lockfile that also has a top-level dependencies key', () => {
    const lock = baseLock({}, {
      dependencies: { evil: { version: '1.0.0', resolved: 'http://evil.example/x.tgz' } },
    });
    expectRejected(runCheck(basePkg(), lock), 'dependencies');
  });

  it('rejects a lockfile entry that is not an object', () => {
    expectRejected(runCheck(basePkg(), baseLock({ 'node_modules/evil': 'x' })), 'node_modules/evil');
  });
});

// N2: peers in the root and every workspace, and non-glob workspaces.
describe('Lockfile check: peerDependencies and workspaces (N2)', () => {
  it.each([
    'npm:evil@*',
    'latest',
    'next',
    'github:user/repo',
    'user/repo',
    'git+https://github.com/user/repo.git',
    'git://github.com/user/repo.git',
    'http://evil.example/x.tgz',
    'https://evil.example/x.tgz',
    'file:../evil',
    'link:../evil',
    'workspace:*',
    '',
    '^1.0.0 || npm:evil@*',
  ])('rejects workspace peer spec "%s"', (spec) => {
    const result = runCheck(basePkg(), baseLock(), {
      'packages/api': { name: '@portcullis/api', peerDependencies: { 'left-pad': spec } },
    });
    expectRejected(result, 'packages/api/package.json', 'peerDependencies.left-pad');
  });

  it('rejects a root peer that is a protocol', () => {
    const result = runCheck(basePkg({ peerDependencies: { 'left-pad': 'npm:evil@*' } }), baseLock());
    expectRejected(result, 'package.json', 'peerDependencies.left-pad');
  });

  it('pin-checks a non-glob workspace', () => {
    const pkg = basePkg({ workspaces: ['apps/*', 'packages/*', 'tools/gen'] });
    const result = runCheck(pkg, baseLock(), {
      'tools/gen': { name: 'gen', dependencies: { evil: 'npm:evil@1.0.0' } },
    });
    expectRejected(result, 'tools/gen/package.json', 'npm:evil@1.0.0');
  });

  it('checks peers of a non-glob workspace', () => {
    const pkg = basePkg({ workspaces: ['apps/*', 'packages/*', 'tools/gen'] });
    const result = runCheck(pkg, baseLock(), {
      'tools/gen': { name: 'gen', peerDependencies: { evil: 'github:user/repo' } },
    });
    expectRejected(result, 'tools/gen/package.json', 'peerDependencies.evil');
  });

  it('rejects a declared non-glob workspace without a package.json', () => {
    const pkg = basePkg({ workspaces: ['apps/*', 'packages/*', 'tools/missing'] });
    expectRejected(runCheck(pkg, baseLock()), 'tools/missing');
  });

  it('rejects a workspace pattern it does not understand', () => {
    const pkg = basePkg({ workspaces: ['apps/**'] });
    expectRejected(runCheck(pkg, baseLock()), 'apps/**');
  });
});

// N3: integrity is exactly one sha512 token.
describe('Lockfile check: integrity (N3)', () => {
  it.each([
    [`${SHA512} sha1-BBBB`],
    [`sha1-${Buffer.alloc(20, 1).toString('base64')}`],
    ['sha512-AAAA'],
    [`sha512-${Buffer.alloc(64, 7).toString('base64')}!`],
    [` ${SHA512}`],
  ])('rejects integrity "%s"', (integrity) => {
    const lock = baseLock({
      'node_modules/pkg1': {
        version: '1.0.0',
        resolved: 'https://registry.npmjs.org/pkg1/-/pkg1-1.0.0.tgz',
        integrity,
      },
    });
    expectRejected(runCheck(basePkg(), lock), 'node_modules/pkg1', 'integrity');
  });
});

// N4: the overrides allowlist holds at every level.
describe('Lockfile check: overrides (N4)', () => {
  const withOverrides = (overrides) =>
    basePkg({ devDependencies: { typescript: '6.0.3', vite: '6.4.4' }, overrides });

  it.each([
    ['an extra sub-key', { 'openapi-typescript': { typescript: '$typescript', anything: '1.0.0' } }],
    ['another $ reference', { 'openapi-typescript': { typescript: '$vite' } }],
    ['an exact version in place of the reference', { 'openapi-typescript': { typescript: '6.0.3' } }],
    ['a nested object', { 'openapi-typescript': { typescript: { evil: '1.0.0' } } }],
    ['a nested "." key', { 'openapi-typescript': { '.': '7.0.0', typescript: '$typescript' } }],
    ['another top-level key', { 'openapi-typescript': { typescript: '$typescript' }, react: '19.0.0' }],
    ['a string at the top level', { 'openapi-typescript': '7.0.0' }],
    ['a non-object overrides', 'evil'],
    ['an array', [{ 'openapi-typescript': { typescript: '$typescript' } }]],
    ['a null value', { 'openapi-typescript': null }],
  ])('rejects %s', (_label, overrides) => {
    expectRejected(runCheck(withOverrides(overrides), baseLock()), 'overrides');
  });

  it('rejects overrides in a workspace package.json', () => {
    const result = runCheck(basePkg(), baseLock(), {
      'packages/api': { name: '@portcullis/api', overrides: { evil: '1.0.0' } },
    });
    expectRejected(result, 'packages/api/package.json', 'overrides');
  });
});

// T6 (final review): no workspace and no lockfile key may leave ui/.
describe('Lockfile check: paths stay inside ui/', () => {
  const evil = { name: '@portcullis/evil' };

  it('rejects a workspace folder starting with ".."', () => {
    const pkg = basePkg({ workspaces: ['apps/*', 'packages/*', '../evil'] });
    const lock = baseLock({ 'node_modules/@portcullis/evil': { link: true, resolved: '../evil' } });
    expectRejected(runCheck(pkg, lock, { '../evil': evil }), '"../evil"', 'inside ui/');
  });

  it('rejects a "dir/*" workspace glob starting with ".."', () => {
    const pkg = basePkg({ workspaces: ['apps/*', 'packages/*', '../outside/*'] });
    const lock = baseLock({ 'node_modules/@portcullis/evil': { link: true, resolved: '../outside/evil' } });
    expectRejected(runCheck(pkg, lock, { '../outside/evil': evil }), '"../outside/*"', 'inside ui/');
  });

  it('rejects a workspace folder that leaves ui/ through a ".." segment', () => {
    const pkg = basePkg({ workspaces: ['apps/*', 'packages/*', 'apps/../../evil'] });
    expectRejected(runCheck(pkg, baseLock(), { '../evil': evil }), '"apps/../../evil"', 'inside ui/');
  });

  it('rejects an absolute workspace folder', () => {
    const abs = join(tmpdir(), 'check-lockfile-abs-never-created');
    const pkg = basePkg({ workspaces: ['apps/*', 'packages/*', abs] });
    expectRejected(runCheck(pkg, baseLock()), JSON.stringify(abs), 'inside ui/');
  });

  it.each([
    ['a node_modules key with a ".." segment', 'node_modules/../../evil'],
    ['a nested node_modules key with a ".." segment', 'apps/hub/node_modules/../../../evil'],
    ['a workspace-looking key with a ".." segment', 'apps/../packages/api'],
    ['an absolute key', '/abs/node_modules/evil'],
  ])('rejects %s', (_label, key) => {
    const lock = baseLock({
      [key]: {
        version: '1.0.0',
        resolved: 'https://registry.npmjs.org/evil/-/evil-1.0.0.tgz',
        integrity: SHA512,
      },
    });
    expectRejected(runCheck(basePkg(), lock), key, 'inside ui/');
  });

  it('rejects a link whose resolved has a ".." segment', () => {
    const lock = baseLock({ 'node_modules/@portcullis/x': { link: true, resolved: 'apps/../packages/api' } });
    expectRejected(runCheck(basePkg(), lock), 'node_modules/@portcullis/x', 'apps/../packages/api', 'inside ui/');
  });
});

describe('Lockfile check: bundled dependencies (inBundle)', () => {
  // A bundler with resolved + integrity, shipping @s/a (which bundles b) in its tarball.
  const bundler = {
    version: '1.0.0',
    resolved: 'https://registry.npmjs.org/bundler/-/bundler-1.0.0.tgz',
    integrity: SHA512,
    bundleDependencies: ['@s/a', 'b'],
  };
  const member = (extra = {}) => ({ version: '1.0.0', inBundle: true, ...extra });

  it('accepts bundle members under a bundler that has resolved and integrity', () => {
    const lock = baseLock({
      'node_modules/bundler': bundler,
      'node_modules/bundler/node_modules/@s/a': member(),
      'node_modules/bundler/node_modules/b': member(),
      'node_modules/bundler/node_modules/@s/a/node_modules/c': member(),
    });
    const result = runCheck(basePkg(), lock);
    expect(result.stderr).toBe('');
    expect(result.passed).toBe(true);
  });

  it('rejects a forged entry without integrity that is not inBundle', () => {
    const lock = baseLock({
      'node_modules/bundler': bundler,
      'node_modules/bundler/node_modules/b': { version: '1.0.0' },
    });
    expectRejected(runCheck(basePkg(), lock), 'node_modules/bundler/node_modules/b', 'missing resolved', 'missing integrity');
  });

  it('rejects a top-level inBundle entry (no bundler)', () => {
    const lock = baseLock({ 'node_modules/evil': member() });
    expectRejected(runCheck(basePkg(), lock), 'node_modules/evil', 'not under a bundling package');
  });

  it('rejects inBundle that is not exactly true', () => {
    const lock = baseLock({
      'node_modules/bundler': bundler,
      'node_modules/bundler/node_modules/b': member({ inBundle: 'yes' }),
    });
    expectRejected(runCheck(basePkg(), lock), 'node_modules/bundler/node_modules/b', 'exactly true');
  });

  it('rejects a bundle member whose bundler has no integrity', () => {
    const { integrity, ...noIntegrity } = bundler;
    const lock = baseLock({
      'node_modules/bundler': noIntegrity,
      'node_modules/bundler/node_modules/b': member(),
    });
    expectRejected(runCheck(basePkg(), lock), 'node_modules/bundler/node_modules/b', 'no single sha512 integrity');
  });

  it('rejects a bundle member whose bundler is not on the registry', () => {
    const lock = baseLock({
      'node_modules/bundler': { ...bundler, resolved: 'https://evil.example/bundler.tgz' },
      'node_modules/bundler/node_modules/b': member(),
    });
    expectRejected(runCheck(basePkg(), lock), 'node_modules/bundler/node_modules/b', 'resolved');
  });

  it('rejects a bundle member the bundler does not list in bundleDependencies', () => {
    const lock = baseLock({
      'node_modules/bundler': bundler,
      'node_modules/bundler/node_modules/evil': member(),
    });
    expectRejected(runCheck(basePkg(), lock), 'node_modules/bundler/node_modules/evil', 'bundleDependencies');
  });

  it('rejects a bundle member under a workspace folder or a link', () => {
    const lock = baseLock({
      'apps/hub/node_modules/b': member(),
      'node_modules/@portcullis/hub/node_modules/b': member(),
    });
    expectRejected(runCheck(basePkg(), lock), 'apps/hub/node_modules/b', 'node_modules/@portcullis/hub/node_modules/b');
  });

  it('still validates resolved and integrity when a bundle member has them', () => {
    const lock = baseLock({
      'node_modules/bundler': bundler,
      'node_modules/bundler/node_modules/b': member({ resolved: 'https://evil.example/b.tgz', integrity: SHA512 }),
    });
    expectRejected(runCheck(basePkg(), lock), 'node_modules/bundler/node_modules/b', 'resolved does not start with');
  });
});
