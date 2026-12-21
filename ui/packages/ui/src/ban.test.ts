/**
 * Test: ban window.confirm, alert, prompt in all components
 */
import { readFileSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { describe, it, expect } from 'vitest';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

describe('banned APIs', () => {
  it('no component uses window.confirm, alert or prompt', () => {
    const srcDir = join(__dirname);
    const files = readdirSync(srcDir).filter(
      (f) => (f.endsWith('.ts') || f.endsWith('.tsx')) && !f.endsWith('.test.ts') && !f.endsWith('.test.tsx')
    );

    const violations: string[] = [];

    for (const file of files) {
      const content = readFileSync(join(srcDir, file), 'utf8');
      const lines = content.split('\n');

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const trimmed = line.trim();

        // Skip comments
        if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
          continue;
        }

        // Check for banned window methods
        if (/\bwindow\.(confirm|alert|prompt)\s*\(/.test(line)) {
          violations.push(`${file}:${i + 1} contains window.${RegExp.$1}(`);
        }

        // Check for bare calls, but not function declarations or names in strings/exports
        // Skip if it's part of 'function confirm(' or 'export function confirm(' or 'confirm:' or '{confirm}'
        if (!/(function|export\s+function|\w+:|\{)\s*(confirm|alert|prompt)/.test(line)) {
          if (/\b(confirm|alert|prompt)\s*\(/.test(line)) {
            violations.push(`${file}:${i + 1} contains ${RegExp.$1}(`);
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
