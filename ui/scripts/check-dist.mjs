#!/usr/bin/env node

import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const distDir = join(__dirname, '..', 'dist');
const apps = ['hub', 'people'];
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
      // Allow SHA256SUMS in shared/ directory
      if (basePath === 'shared' && entry === 'SHA256SUMS') {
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

if (hasError) {
  process.exit(1);
}
