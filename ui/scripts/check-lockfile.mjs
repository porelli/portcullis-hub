#!/usr/bin/env node
/**
 * Lockfile and dependency-spec guard for the UI workspace.
 *
 * Usage: node scripts/check-lockfile.mjs [ui-dir]   (default: the ui/ folder)
 *
 * Fails (exit 1, a message per problem) unless:
 * 1. package-lock.json is lockfileVersion 3, has a non-empty `packages`
 *    section and no top-level `dependencies` tree.
 * 2. Every non-link entry under a node_modules/ key (at any depth) has
 *    `resolved` on https://registry.npmjs.org/ and an `integrity` that is
 *    exactly one sha512 token. The one exception: an `inBundle: true`
 *    entry (it ships inside its bundler's tarball) may have neither, when
 *    its bundler is a registry entry with that integrity and names it in
 *    `bundleDependencies` (see bundledBy()).
 * 3. Link entries resolve to a declared workspace folder, and every other
 *    non-node_modules key is a declared workspace folder.
 * 4. In the root and every workspace package.json, dependencies /
 *    devDependencies / optionalDependencies are exact semver versions and
 *    peerDependencies are plain semver ranges (never a protocol, URL,
 *    git shorthand or dist-tag).
 * 5. The root `overrides` equal the allowlist exactly; workspaces have none.
 * 6. Every workspace folder, lockfile key and link `resolved` is a relative
 *    path inside ui/: never absolute, never with a ".." segment.
 */

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, normalize, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const uiDir = resolve(process.argv[2] ?? join(__dirname, '..'));

const REGISTRY = 'https://registry.npmjs.org/';

// Exact semver: X.Y.Z with optional -prerelease and +build.
const EXACT_SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

// A plain semver range (node-semver grammar, without tags or protocols):
//   range-set := range ( '||' range )*
//   range     := partial ' - ' partial | comparator ( ' ' comparator )*
//   comparator:= ( '^' | '~' | '>=' | '<=' | '>' | '<' | '=' )? partial
//   partial   := ( N | x | * ) ( '.' ( N | x | * ) ){0,2} prerelease? build?
const PART = '(?:\\d+|[xX*])';
const PARTIAL = `${PART}(?:\\.${PART}){0,2}(?:-[0-9A-Za-z.-]+)?(?:\\+[0-9A-Za-z.-]+)?`;
const COMPARATOR = `(?:\\^|~|>=|<=|>|<|=)?\\s*${PARTIAL}`;
const HYPHEN = `${PARTIAL}\\s+-\\s+${PARTIAL}`;
const RANGE = `(?:${HYPHEN}|${COMPARATOR}(?:\\s+${COMPARATOR})*)`;
const PEER_RANGE = new RegExp(`^\\s*${RANGE}(?:\\s*\\|\\|\\s*${RANGE})*\\s*$`);

// A single sha512 SRI token: 64 bytes = 86 base64 chars + "==".
const SHA512_INTEGRITY = /^sha512-[A-Za-z0-9+/]{86}==$/;

// The only overrides allowed today, compared exactly at every level.
const ALLOWED_OVERRIDES = { 'openapi-typescript': { typescript: '$typescript' } };

/** A relative path inside ui/: not absolute (POSIX or Windows), no backslash, no ".." segment. */
function insideUI(p) {
  return (
    typeof p === 'string' &&
    p !== '' &&
    !isAbsolute(p) &&
    !/^[A-Za-z]:/.test(p) &&
    !p.includes('\\') &&
    !p.split('/').includes('..')
  );
}

const OUTSIDE = 'must be a relative path inside ui/ (not absolute, no ".." segment)';

const isPlainObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

function readJSON(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/**
 * Resolve the root's `workspaces` to folders. Only `dir/*` globs and plain
 * folders are understood; any other pattern is an error (fail closed).
 * Returns [{ folder, pkg }] for every workspace with a package.json.
 */
function resolveWorkspaces(rootPkg, errors) {
  const out = [];
  const list = rootPkg.workspaces ?? [];
  if (!Array.isArray(list)) {
    errors.push('package.json: workspaces must be an array of folders');
    return out;
  }
  for (const ws of list) {
    if (typeof ws !== 'string') {
      errors.push(`package.json: workspace entry ${JSON.stringify(ws)} is not a string`);
      continue;
    }
    if (!insideUI(ws)) {
      errors.push(`package.json: workspace ${JSON.stringify(ws)} ${OUTSIDE}`);
      continue;
    }
    if (ws.endsWith('/*') && !/[*?[\]{}!]/.test(ws.slice(0, -2))) {
      const base = ws.slice(0, -2);
      const baseDir = join(uiDir, base);
      if (!existsSync(baseDir)) continue;
      for (const entry of readdirSync(baseDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const pkgPath = join(baseDir, entry.name, 'package.json');
        if (existsSync(pkgPath)) {
          out.push({ folder: normalize(`${base}/${entry.name}`), pkg: readJSON(pkgPath) });
        }
      }
    } else if (/[*?[\]{}!]/.test(ws)) {
      errors.push(`package.json: workspace pattern "${ws}" is not supported (only "dir/*" or a folder)`);
    } else {
      const pkgPath = join(uiDir, ws, 'package.json');
      if (!existsSync(pkgPath)) {
        errors.push(`package.json: declared workspace "${ws}" has no package.json`);
        continue;
      }
      out.push({ folder: normalize(ws), pkg: readJSON(pkgPath) });
    }
  }
  return out;
}

/** The lockfile key of the package whose node_modules/ holds `path`, or null at the top. */
function parentKey(path) {
  const at = path.lastIndexOf('/node_modules/');
  return at === -1 ? null : path.slice(0, at);
}

/** The package name at the end of a node_modules key ("@scope/name" or "name"). */
function nameOf(path) {
  return path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
}

/**
 * An `inBundle` entry is accepted without resolved/integrity only when:
 * - inBundle is exactly true and the entry is not a link;
 * - every package between it and its bundler is itself inBundle: true;
 * - the bundler (the nearest ancestor that is not inBundle) is a
 *   node_modules entry, not a link, with a registry `resolved`, a single
 *   sha512 `integrity`, and a `bundleDependencies` array that names the
 *   first bundled package under it.
 * Returns a problem string, or null when the entry is a proven bundle member.
 */
function bundledBy(path, pkg, packages) {
  if (pkg.inBundle !== true) return 'inBundle must be exactly true';
  let child = path;
  for (;;) {
    const parent = parentKey(child);
    if (parent === null) return 'inBundle entry is not under a bundling package';
    const p = packages[parent];
    if (!isPlainObject(p) || !parent.includes('node_modules/')) {
      return `inBundle entry's parent "${parent}" is not a node_modules package`;
    }
    if (p.inBundle === true) {
      child = parent;
      continue;
    }
    if (p.inBundle !== undefined) return `inBundle entry's parent "${parent}" has a non-boolean inBundle`;
    if (p.link) return `inBundle entry's bundler "${parent}" is a link`;
    if (typeof p.resolved !== 'string' || !p.resolved.startsWith(REGISTRY)) {
      return `inBundle entry's bundler "${parent}" has no ${REGISTRY} resolved`;
    }
    if (typeof p.integrity !== 'string' || !SHA512_INTEGRITY.test(p.integrity)) {
      return `inBundle entry's bundler "${parent}" has no single sha512 integrity`;
    }
    if (!Array.isArray(p.bundleDependencies) || !p.bundleDependencies.includes(nameOf(child))) {
      return `inBundle entry's bundler "${parent}" does not list "${nameOf(child)}" in bundleDependencies`;
    }
    return null;
  }
}

function checkLockfile(lockfile, workspaceFolders, errors) {
  if (!isPlainObject(lockfile)) {
    errors.push('package-lock.json: not a JSON object');
    return;
  }
  if (lockfile.lockfileVersion !== 3) {
    errors.push(`package-lock.json: lockfileVersion must be 3 (found ${JSON.stringify(lockfile.lockfileVersion)})`);
  }
  if ('dependencies' in lockfile) {
    errors.push('package-lock.json: a top-level "dependencies" tree is not allowed (lockfileVersion 3 uses "packages" only)');
  }
  const packages = lockfile.packages;
  if (!isPlainObject(packages) || Object.keys(packages).length === 0) {
    errors.push('package-lock.json: "packages" must be a non-empty object');
    return;
  }

  for (const [path, pkg] of Object.entries(packages)) {
    if (path === '') continue;
    if (!insideUI(path)) {
      errors.push(`${path}: lockfile key ${OUTSIDE}`);
      continue;
    }
    if (!isPlainObject(pkg)) {
      errors.push(`${path}: lockfile entry is not an object`);
      continue;
    }

    if (path.includes('node_modules/')) {
      if (pkg.link) {
        if (typeof pkg.resolved !== 'string') {
          errors.push(`${path}: link entry missing resolved field`);
        } else if (!insideUI(pkg.resolved)) {
          errors.push(`${path}: link resolved "${pkg.resolved}" ${OUTSIDE}`);
        } else if (!workspaceFolders.has(normalize(pkg.resolved))) {
          errors.push(`${path}: link resolved "${pkg.resolved}" is not a declared workspace folder`);
        }
        continue;
      }
      if (pkg.inBundle !== undefined) {
        // A bundled dependency ships inside its bundler's tarball, so npm
        // records no resolved/integrity for it: the bundler's integrity
        // covers its bytes. Accepted only when bundledBy() proves that.
        const problem = bundledBy(path, pkg, packages);
        if (problem) {
          errors.push(`${path}: ${problem}`);
          continue;
        }
        if (pkg.resolved === undefined && pkg.integrity === undefined) continue;
      }
      if (typeof pkg.resolved !== 'string') {
        errors.push(`${path}: missing resolved field`);
      } else if (!pkg.resolved.startsWith(REGISTRY)) {
        errors.push(`${path}: resolved does not start with ${REGISTRY}`);
      }
      if (pkg.integrity === undefined) {
        errors.push(`${path}: missing integrity field`);
      } else if (typeof pkg.integrity !== 'string' || !SHA512_INTEGRITY.test(pkg.integrity)) {
        errors.push(`${path}: integrity must be exactly one sha512-<base64> token`);
      }
    } else if (!workspaceFolders.has(normalize(path))) {
      errors.push(`${path}: non-node_modules entry is not a declared workspace folder`);
    }
  }
}

function checkSpecs(pkg, pkgPath, errors) {
  for (const depType of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    const deps = pkg[depType];
    if (deps === undefined) continue;
    if (!isPlainObject(deps)) {
      errors.push(`${pkgPath}: ${depType} must be an object`);
      continue;
    }
    const peer = depType === 'peerDependencies';
    for (const [name, spec] of Object.entries(deps)) {
      const ok = typeof spec === 'string' && (peer ? PEER_RANGE.test(spec) : EXACT_SEMVER.test(spec));
      if (!ok) {
        const want = peer
          ? 'a plain semver range (no protocol, URL, git shorthand or dist-tag)'
          : 'an exact semver version (X.Y.Z)';
        errors.push(`${pkgPath}: ${depType}.${name} = ${JSON.stringify(spec)} is not ${want}`);
      }
    }
  }
}

/** Compare `actual` to `allowed` exactly, reporting the first difference per path. */
function checkOverrides(actual, allowed, where, errors) {
  if (typeof allowed === 'string') {
    if (actual !== allowed) {
      errors.push(`package.json: ${where} = ${JSON.stringify(actual)} is not allowed (only ${JSON.stringify(allowed)})`);
    }
    return;
  }
  if (!isPlainObject(actual)) {
    errors.push(`package.json: ${where} must be an object (found ${JSON.stringify(actual)})`);
    return;
  }
  for (const key of Object.keys(actual)) {
    if (!Object.hasOwn(allowed, key)) {
      errors.push(`package.json: ${where}[${JSON.stringify(key)}] is not in the overrides allowlist`);
    }
  }
  for (const key of Object.keys(allowed)) {
    if (Object.hasOwn(actual, key)) {
      checkOverrides(actual[key], allowed[key], `${where}[${JSON.stringify(key)}]`, errors);
    }
  }
}

function main() {
  const errors = [];
  const rootPkg = readJSON(join(uiDir, 'package.json'));
  const lockfile = readJSON(join(uiDir, 'package-lock.json'));

  const workspaces = resolveWorkspaces(rootPkg, errors);
  const folders = new Set(workspaces.map((w) => w.folder));

  checkLockfile(lockfile, folders, errors);

  checkSpecs(rootPkg, 'package.json', errors);
  if (rootPkg.overrides !== undefined) {
    checkOverrides(rootPkg.overrides, ALLOWED_OVERRIDES, 'overrides', errors);
  }
  for (const { folder, pkg } of workspaces) {
    const pkgPath = `${folder}/package.json`;
    checkSpecs(pkg, pkgPath, errors);
    if (pkg.overrides !== undefined) {
      errors.push(`${pkgPath}: overrides are only allowed in the root package.json`);
    }
  }

  if (errors.length > 0) {
    console.error('Lockfile / dependency check FAILED:');
    errors.slice(0, 50).forEach((err) => console.error('  -', err));
    if (errors.length > 50) console.error(`  ... and ${errors.length - 50} more errors`);
    return 1;
  }
  console.log('✓ Lockfile integrity check passed');
  console.log('✓ Dependency pinning check passed');
  return 0;
}

let code;
try {
  code = main();
} catch (err) {
  console.error(`Lockfile / dependency check FAILED: ${err instanceof Error ? err.message : String(err)}`);
  code = 1;
}
process.exit(code);
