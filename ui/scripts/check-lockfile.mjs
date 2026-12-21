#!/usr/bin/env node
/**
 * Check lockfile integrity and dependency pinning.
 *
 * Ensures:
 * 1. Every non-link node_modules/* entry has resolved (https://registry.npmjs.org/...)
 * 2. Every non-link node_modules/* entry has integrity (sha512-...)
 * 3. Every direct dependency in every workspace package.json is exactly pinned (no ranges)
 *
 * Exit 0 if all checks pass, 1 otherwise.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const uiDir = join(__dirname, '..');

function checkLockfile() {
  const lockfilePath = join(uiDir, 'package-lock.json');
  const lockfile = JSON.parse(readFileSync(lockfilePath, 'utf8'));

  const packages = lockfile.packages || {};
  const errors = [];

  // Check every node_modules/* entry for resolved and integrity
  for (const [path, pkg] of Object.entries(packages)) {
    if (path.startsWith('node_modules/') && !pkg.link) {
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
  checkPackageJsonPins(rootPkg, 'package.json', errors);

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
            checkPackageJsonPins(pkg, `${baseDir}/${entry}/package.json`, errors);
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

function checkPackageJsonPins(pkg, pkgPath, errors) {
  const depTypes = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];

  for (const depType of depTypes) {
    const deps = pkg[depType] || {};
    for (const [name, version] of Object.entries(deps)) {
      // Check for exact version (no ranges)
      if (version.match(/^[\^~*]/) || version.includes(' ') || version.startsWith('git') ||
          version.startsWith('http') || version.startsWith('file') || version.startsWith('link')) {
        errors.push(`${pkgPath}: ${depType}.${name} = "${version}" is not an exact version`);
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
