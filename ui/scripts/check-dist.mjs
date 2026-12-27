#!/usr/bin/env node

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { checkApp } from './check-theme-init.mjs';
import { checkBranding } from './branding.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const distDir = join(__dirname, '..', 'dist');
const apps = ['hub', 'people', 'vpn'];
// Each app's path prefix (basePath): the VPN export lives under /vpn/.
const bases = { hub: '', people: '', vpn: '/vpn' };
const allowedExtensions = new Set([
  '.html',
  '.txt',
  '.ico',
  '.svg',
  '.png',
  '.webp',
  '.woff2',
  '.json',
  '.xml',
  '.css',
  '.webmanifest',
]);

let hasError = false;

// Check that both index.html files exist
for (const app of apps) {
  const indexPath = join(distDir, app, 'index.html');
  if (!existsSync(indexPath)) {
    console.error(`Missing: ${indexPath}`);
    hasError = true;
  }
}

// Check that shared assets exist
const sharedDir = join(distDir, 'shared');
const requiredShared = [
  'portcullis-tokens.css',
  'portcullis-base.css',
  'fonts/portcullis-fonts.css',
  'fonts/LICENSE-Inter.txt',
  'fonts/LICENSE-JetBrainsMono.txt',
  'fonts/inter-latin-wght-normal.woff2',
  'fonts/jetbrains-mono-latin-wght-normal.woff2',
  'check-shared-css.sh',
  'copy-shared-css.sh',
  'SHA256SUMS',
];
for (const file of requiredShared) {
  const filePath = join(sharedDir, file);
  if (!existsSync(filePath)) {
    console.error(`Missing: shared/${file}`);
    hasError = true;
  }
}

// Check all files under dist/<app>/ (outside _next/) have allowed extensions
function checkFiles(dir, basePath) {
  if (!existsSync(dir)) {
    return;
  }

  const entries = readdirSync(dir);
  for (const entry of entries) {
    const fullPath = join(dir, entry);
    const relativePath = join(basePath, entry);
    const stat = statSync(fullPath);

    if (stat.isDirectory()) {
      // Skip _next/ directory
      if (entry === '_next') {
        continue;
      }
      checkFiles(fullPath, relativePath);
    } else if (stat.isFile()) {
      // Allow SHA256SUMS and .sh scripts in shared/ directory
      if (basePath === 'shared' && (entry === 'SHA256SUMS' || entry.endsWith('.sh'))) {
        continue;
      }
      // Allow each app's /theme-init.js and /freshauth-callback.js (its root only; checked below)
      if (apps.includes(basePath) && (entry === 'theme-init.js' || entry === 'freshauth-callback.js')) {
        continue;
      }
      const ext = extname(entry);
      if (!allowedExtensions.has(ext)) {
        console.error(`Forbidden extension: ${relativePath}`);
        hasError = true;
      }
    }
  }
}

for (const app of apps) {
  const appDir = join(distDir, app);
  checkFiles(appDir, app);
}

// Check shared/ directory
checkFiles(sharedDir, 'shared');

// Every exported HTML file loads /freshauth-callback.js, then /theme-init.js, first in <head> (no CSP hash needed)
for (const app of apps) {
  for (const e of checkApp(join(distDir, app), bases[app])) {
    console.error(`${app}/${e}`);
    hasError = true;
  }
}

// The hub and people exports carry the logo and favicon set, byte for byte (branding.mjs).
for (const app of ['hub', 'people']) {
  for (const e of checkBranding(join(distDir, app), app)) {
    console.error(e);
    hasError = true;
  }
}

// The people export never answers /vpn/: that is the VPN export's (Plan 9g).
if (existsSync(join(distDir, 'people', 'vpn'))) {
  console.error('people/vpn/ exists: /vpn/ is the VPN export (apps/vpn), never a people page');
  hasError = true;
}

// Each export's total size (every file under dist/<app>/) stays under its
// ceiling: the size measured at the cutover (Plan 11 Task 6, 2026-12-27:
// hub 2,491,734 B, people 1,615,274 B, vpn 1,020,981 B) × 1.25, rounded up
// to 100 KB (102,400 B). The Plan 1 baseline was about 2.1 MB in total.
// Raise a ceiling on purpose, with the new measurement here.
const MAX_BYTES = { hub: 31 * 102400, people: 20 * 102400, vpn: 13 * 102400 };
function dirBytes(dir) {
  let total = 0;
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    total += stat.isDirectory() ? dirBytes(fullPath) : stat.size;
  }
  return total;
}
for (const app of apps) {
  const appDir = join(distDir, app);
  if (!existsSync(appDir)) {
    continue;
  }
  const bytes = dirBytes(appDir);
  if (bytes > MAX_BYTES[app]) {
    console.error(
      `${app}: the export is ${bytes} bytes, over its ceiling of ${MAX_BYTES[app]} (check-dist.mjs MAX_BYTES)`
    );
    hasError = true;
  }
}

// Check that CSS contains utility classes and token definitions

const distBase = distDir;
for (const app of apps) {
  // CSS files are in _next/static/chunks/ in Next.js 16
  const chunksDir = join(distBase, app, '_next', 'static', 'chunks');
  if (!existsSync(chunksDir)) {
    console.error(`${app}: Chunks directory not found at ${chunksDir}`);
    hasError = true;
    continue;
  }

  const cssFiles = readdirSync(chunksDir).filter((f) => f.endsWith('.css'));
  if (cssFiles.length === 0) {
    console.error(`${app}: No CSS files found in chunks`);
    hasError = true;
    continue;
  }

  // Read all CSS files
  const allCSS = cssFiles.map((f) => readFileSync(join(chunksDir, f), 'utf8')).join('\n');

  // Check for utility classes used in components
  const requiredUtilities = ['.bg-accent', '.bg-danger', '.text-text-muted'];
  for (const util of requiredUtilities) {
    if (!allCSS.includes(util)) {
      console.error(`${app}: Missing utility class ${util}`);
      hasError = true;
    }
  }

  // Check for token definitions
  if (!allCSS.includes('--pc-touch')) {
    console.error(`${app}: Missing token definition --pc-touch`);
    hasError = true;
  }

  // Check for theme media query (with or without space after colon)
  if (
    !allCSS.includes('@media (prefers-color-scheme:light)') &&
    !allCSS.includes('@media (prefers-color-scheme: light)')
  ) {
    console.error(`${app}: Missing prefers-color-scheme light theme`);
    hasError = true;
  }
}

if (hasError) {
  process.exit(1);
}

console.log('✓ The three exports exist (hub, people, vpn)');
console.log('✓ Every HTML file loads /freshauth-callback.js, then /theme-init.js, first in <head>');
console.log('✓ The hub and people exports carry the logo and favicon set');
console.log('✓ CSS contains required utilities and tokens');
console.log('✓ Each export is under its size ceiling (MAX_BYTES)');
