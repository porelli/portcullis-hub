#!/usr/bin/env node

import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { parse } from 'parse5';

// Hash script text as the browser does (UTF-8 bytes, base64 sha256)
function hashScript(text) {
  return 'sha256-' + createHash('sha256').update(text, 'utf8').digest('base64');
}

// Check if script type executes JavaScript
function isExecutingScriptType(type) {
  if (!type) return true; // empty type = JavaScript
  const t = type.toLowerCase().trim();
  if (t === 'module' || t === 'text/javascript' ||
      t === 'application/javascript' || t === 'text/ecmascript' ||
      t === 'application/ecmascript') {
    return true;
  }
  // application/json, application/ld+json, etc. don't execute
  return false;
}

// Check if an element has inline event handlers
function hasInlineEventHandler(node) {
  if (!node.attrs) return false;
  for (const attr of node.attrs) {
    if (attr.name.startsWith('on')) {
      return attr.name;
    }
    // Check for javascript: URLs
    if ((attr.name === 'href' || attr.name === 'src' || attr.name === 'action') &&
        attr.value && attr.value.trim().toLowerCase().startsWith('javascript:')) {
      return attr.name + ' with javascript:';
    }
  }
  return false;
}

// Extract inline script hashes from HTML
function extractHashes(htmlPath, htmlContent) {
  const doc = parse(htmlContent);
  const hashes = [];
  // Each script once (replaces TestPagesLoadEachScriptOnce): a page
  // loading a script twice runs its listeners twice.
  const srcs = new Set();
  const inline = new Set();

  function walk(node) {
    // Check for inline event handlers on any element
    const handler = hasInlineEventHandler(node);
    if (handler) {
      console.error(`inline event handler in ${htmlPath}: ${node.nodeName} ${handler}`);
      process.exit(1);
    }

    // Extract inline scripts
    if (node.nodeName === 'script') {
      // Check if it has src (external script)
      let hasSrc = false;
      let scriptType = '';
      if (node.attrs) {
        for (const attr of node.attrs) {
          if (attr.name === 'src') {
            hasSrc = true;
            if (srcs.has(attr.value)) {
              console.error(`${htmlPath} loads ${attr.value} twice`);
              process.exit(1);
            }
            srcs.add(attr.value);
          }
          if (attr.name === 'type') {
            scriptType = attr.value;
          }
        }
      }

      // Skip external scripts and non-executing types
      if (!hasSrc && isExecutingScriptType(scriptType)) {
        // Extract text content
        if (node.childNodes && node.childNodes.length > 0) {
          for (const child of node.childNodes) {
            if (child.nodeName === '#text' && child.value) {
              if (inline.has(child.value)) {
                console.error(`${htmlPath} has the same inline script twice`);
                process.exit(1);
              }
              inline.add(child.value);
              hashes.push(hashScript(child.value));
            }
          }
        }
      }
    }

    // Walk children
    if (node.childNodes) {
      for (const child of node.childNodes) {
        walk(child);
      }
    }
  }

  walk(doc);
  return hashes;
}

// Find all HTML files recursively
function findHTMLFiles(dir) {
  const results = [];
  const entries = readdirSync(dir);

  for (const entry of entries) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);

    if (stat.isDirectory()) {
      results.push(...findHTMLFiles(fullPath));
    } else if (stat.isFile() && entry.endsWith('.html')) {
      results.push(fullPath);
    }
  }

  return results;
}

// Main
function main() {
  const distDir = process.argv[2];
  if (!distDir) {
    console.error('Usage: csp-manifest.mjs <dist-dir>');
    process.exit(1);
  }

  const htmlFiles = findHTMLFiles(distDir);
  const manifest = {};

  for (const htmlPath of htmlFiles) {
    const relativePath = relative(distDir, htmlPath);
    const content = readFileSync(htmlPath, 'utf8');
    const hashes = extractHashes(relativePath, content);
    manifest[relativePath] = hashes;
  }

  writeFileSync(join(distDir, 'csp.json'), JSON.stringify(manifest, null, 2));
}

main();
