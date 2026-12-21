#!/usr/bin/env node
/**
 * Check lockfile integrity and dependency pinning.
 *
 * Ensures:
 * 1. Every non-link node_modules/* entry (anywhere in key) has resolved (https://registry.npmjs.org/...)
 * 2. Every non-link node_modules/* entry has integrity (sha512-...)
 * 3. Every direct dependency in every workspace package.json is exactly pinned (strict semver)
 * 4. Overrides only contain exact semver or $<name> references
 * 5. Link entries point to declared workspace folders
 * 6. Non-node_modules keys (except "") are declared workspace folders
 *
 * Exit 0 if all checks pass, 1 otherwise.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const uiDir = join(__dirname, '..');

// Strict semver: X.Y.Z with optional -prerelease+buildmeta
const STRICT_SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

function checkLockfile() {
  const lockfilePath = join(uiDir, 'package-lock.json');
  const lockfile = JSON.parse(readFileSync(lockfilePath, 'utf8'));

  const packages = lockfile.packages || {};
  const errors = [];

  // Get declared workspace folders
  const rootPkgPath = join(uiDir, 'package.json');
  const rootPkg = JSON.parse(readFileSync(rootPkgPath, 'utf8'));
  const declaredWorkspaces = new Set();

  for (const ws of (rootPkg.workspaces || [])) {
    if (ws.endsWith('/*')) {
      const baseDir = ws.slice(0, -2);
      const workspaceDir = join(uiDir, baseDir);
      try {
        const entries = readdirSync(workspaceDir);
        for (const entry of entries) {
          const pkgPath = join(workspaceDir, entry, 'package.json');
          try {
            readFileSync(pkgPath);
            declaredWorkspaces.add(normalize(`${baseDir}/${entry}`));
          } catch {
            // No package.json, not a workspace
          }
        }
      } catch {
        // Workspace directory doesn't exist
      }
    } else {
      declaredWorkspaces.add(normalize(ws));
    }
  }

  // Check every entry in packages
  for (const [path, pkg] of Object.entries(packages)) {
    // Skip root entry
    if (path === '') continue;

    // Check if this is a node_modules entry (anywhere in the path)
    if (path.includes('node_modules/')) {
      if (pkg.link) {
        // Link entries must have resolved pointing to a declared workspace folder
        if (!pkg.resolved) {
          errors.push(`${path}: link entry missing resolved field`);
        } else {
          const normalizedResolved = normalize(pkg.resolved);
          if (!declaredWorkspaces.has(normalizedResolved)) {
            errors.push(`${path}: link resolved "${pkg.resolved}" is not a declared workspace folder`);
          }
        }
      } else {
        // Non-link node_modules entries must have resolved and integrity
        if (!pkg.resolved) {
          errors.push(`${path}: missing resolved field`);
        } else if (!pkg.resolved.startsWith('https://registry.npmjs.org/')) {
          errors.push(`${path}: resolved does not start with https://registry.npmjs.org/`);
        }

        if (!pkg.integrity) {
          errors.push(`${path}: missing integrity field`);
        } else if (!pkg.integrity.startsWith('sha512-')) {
          errors.push(`${path}: integrity does not start with sha512-`);
        }
      }
    } else {
      // Non-node_modules, non-root entry must be a declared workspace folder
      const normalizedPath = normalize(path);
      if (!declaredWorkspaces.has(normalizedPath)) {
        errors.push(`${path}: non-node_modules entry is not a declared workspace folder`);
      }
    }
  }

  if (errors.length > 0) {
    console.error('Lockfile integrity check FAILED:');
    errors.slice(0, 10).forEach(err => console.error('  -', err));
    if (errors.length > 10) {
      console.error(`  ... and ${errors.length - 10} more errors`);
    }
    return false;
  }

  return true;
}

function checkDependencyPinning() {
  const errors = [];

  // Check root package.json
  const rootPkg = JSON.parse(readFileSync(join(uiDir, 'package.json'), 'utf8'));

  // Check dependencies (peerDependencies excluded - they're normally ranges)
  checkPackageJsonPins(rootPkg, 'package.json', errors, false);

  // Check overrides
  if (rootPkg.overrides) {
    checkOverrides(rootPkg.overrides, rootPkg, 'package.json', errors);
  }

  // Check workspace packages
  const workspaces = rootPkg.workspaces || [];
  for (const workspace of workspaces) {
    // Handle glob patterns like apps/* and packages/*
    if (workspace.endsWith('/*')) {
      const baseDir = workspace.slice(0, -2);
      const workspaceDir = join(uiDir, baseDir);
      try {
        const entries = readdirSync(workspaceDir);
        for (const entry of entries) {
          const pkgPath = join(workspaceDir, entry, 'package.json');
          try {
            const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
            checkPackageJsonPins(pkg, `${baseDir}/${entry}/package.json`, errors, false);
          } catch {
            // No package.json in this directory, skip
          }
        }
      } catch {
        // Workspace directory doesn't exist, skip
      }
    }
  }

  if (errors.length > 0) {
    console.error('Dependency pinning check FAILED:');
    errors.forEach(err => console.error('  -', err));
    return false;
  }

  return true;
}

function checkPackageJsonPins(pkg, pkgPath, errors, checkPeers) {
  // Check dependencies, devDependencies, optionalDependencies
  // peerDependencies are normally ranges, so we skip them unless checkPeers is true
  const depTypes = ['dependencies', 'devDependencies', 'optionalDependencies'];
  if (checkPeers) {
    depTypes.push('peerDependencies');
  }

  for (const depType of depTypes) {
    const deps = pkg[depType] || {};
    for (const [name, version] of Object.entries(deps)) {
      // Check for exact semver version using allowlist
      if (!STRICT_SEMVER.test(version)) {
        errors.push(`${pkgPath}: ${depType}.${name} = "${version}" is not a strict semver version (X.Y.Z)`);
      }
    }
  }
}

function checkOverrides(overrides, rootPkg, pkgPath, errors) {
  // Allowed overrides: only openapi-typescript → typescript today
  const allowedOverrides = new Set(['openapi-typescript']);

  for (const [pkg, value] of Object.entries(overrides)) {
    if (!allowedOverrides.has(pkg)) {
      errors.push(`${pkgPath}: overrides["${pkg}"] is not in the allowed list`);
      continue;
    }

    // Value must be an object with package → version mappings
    if (typeof value !== 'object' || value === null) {
      errors.push(`${pkgPath}: overrides["${pkg}"] must be an object`);
      continue;
    }

    for (const [subPkg, subVersion] of Object.entries(value)) {
      // Allow exact semver or $<name> reference to a root dependency
      if (subVersion.startsWith('$')) {
        const refName = subVersion.slice(1);
        const rootDeps = {
          ...rootPkg.dependencies,
          ...rootPkg.devDependencies,
          ...rootPkg.optionalDependencies
        };
        if (!rootDeps[refName]) {
          errors.push(`${pkgPath}: overrides["${pkg}"]["${subPkg}"] = "${subVersion}" references unknown dependency "${refName}"`);
        }
      } else if (!STRICT_SEMVER.test(subVersion)) {
        errors.push(`${pkgPath}: overrides["${pkg}"]["${subPkg}"] = "${subVersion}" is not a strict semver version or $<name> reference`);
      }
    }
  }
}

// Run checks
const lockfileOk = checkLockfile();
const pinningOk = checkDependencyPinning();

if (lockfileOk && pinningOk) {
  console.log('✓ Lockfile integrity check passed');
  console.log('✓ Dependency pinning check passed');
  process.exit(0);
} else {
  process.exit(1);
}
