#!/usr/bin/env node

import { cpSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const uiDir = join(__dirname, '..');
const distDir = join(uiDir, 'dist');
// theme-init.js and freshauth-callback.js come with each export (scripts/theme-init.mjs writes them to public/).
const apps = ['hub', 'people', 'vpn'];

// Ensure dist directory exists
if (!existsSync(distDir)) {
  mkdirSync(distDir, { recursive: true });
}

// Copy each app's export
for (const app of apps) {
  const srcDir = join(uiDir, 'apps', app, 'out');
  const destDir = join(distDir, app);

  // Remove existing dist/<app> if it exists
  if (existsSync(destDir)) {
    rmSync(destDir, { recursive: true, force: true });
  }

  // Copy out/ to dist/<app>
  if (existsSync(srcDir)) {
    cpSync(srcDir, destDir, { recursive: true });
    console.log(`Copied ${app} export to dist/${app}/`);
  } else {
    console.error(`Warning: ${srcDir} does not exist`);
  }
}
