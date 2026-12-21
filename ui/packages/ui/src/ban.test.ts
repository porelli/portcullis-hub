/**
 * Test: ban window.confirm, alert, prompt in all components
 */
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { describe, it, expect } from 'vitest';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

function stripComments(code: string): string {
  // Remove single-line comments
  code = code.replace(/\/\/.*$/gm, '');
  // Remove multi-line comments
  code = code.replace(/\/\*[\s\S]*?\*\//g, '');
  return code;
}

function scanDirectory(dir: string, files: string[] = []): string[] {
  const entries = readdirSync(dir);
  for (const entry of entries) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      scanDirectory(fullPath, files);
    } else if ((entry.endsWith('.ts') || entry.endsWith('.tsx')) &&
               !entry.endsWith('.test.ts') && !entry.endsWith('.test.tsx')) {
      files.push(fullPath);
    }
  }
  return files;
}

describe('banned APIs', () => {
  it('no component uses window.confirm, alert or prompt', () => {
    const srcDir = join(__dirname);
    const files = scanDirectory(srcDir);

    const violations: string[] = [];

    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      const withoutComments = stripComments(content);
      const lines = withoutComments.split('\n');

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!; // Non-null: within bounds check

        // Ban window.*, globalThis.*, self.* access to confirm/alert/prompt
        const globalMatch = /\b(?:window|globalThis|self)\s*(?:\.\s*|\[\s*['"])(confirm|alert|prompt)\b/.exec(line);
        if (globalMatch) {
          const methodName = globalMatch[1]!; // Non-null: regex group is not optional
          violations.push(`${file}:${i + 1} contains banned ${methodName} via window/globalThis/self`);
        }

        // Ban bare alert( and prompt( (always forbidden)
        const bareAlertPromptMatch = /(?<![\w.])(alert|prompt)\s*\(/.exec(line);
        if (bareAlertPromptMatch) {
          const methodName = bareAlertPromptMatch[1]!; // Non-null: regex group is not optional
          violations.push(`${file}:${i + 1} contains bare ${methodName}(`);
        }

        // Ban bare confirm( but exempt our own declaration
        if (/(?<![\w.])confirm\s*\(/.test(line)) {
          // Allow only "export function confirm" declarations
          if (!/export\s+function\s+confirm\s*\(/.test(line)) {
            violations.push(`${file}:${i + 1} contains bare confirm(`);
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('catches all banned forms (fixtures)', () => {
    const fixtures = {
      'window.confirm(': 'window.confirm("test")',
      'window.alert(': 'window.alert("test")',
      'window.prompt(': 'window.prompt("test")',
      'globalThis.confirm(': 'globalThis.confirm("test")',
      'globalThis.alert(': 'globalThis.alert("test")',
      'self.confirm(': 'self.confirm("test")',
      'window["confirm"](': 'window["confirm"]("test")',
      'bare alert(': 'alert("test")',
      'bare prompt(': 'prompt("test")',
      'bare confirm(': 'if (confirm("test"))',
    };

    for (const [name, code] of Object.entries(fixtures)) {
      const withoutComments = stripComments(code);
      let caught = false;

      // Check window/globalThis/self variants
      if (/\b(?:window|globalThis|self)\s*(?:\.\s*|\[\s*['"])(confirm|alert|prompt)\b/.test(withoutComments)) {
        caught = true;
      }

      // Check bare alert/prompt
      if (/(?<![\w.])(alert|prompt)\s*\(/.test(withoutComments)) {
        caught = true;
      }

      // Check bare confirm
      if (/(?<![\w.])confirm\s*\(/.test(withoutComments) &&
          !/export\s+function\s+confirm\s*\(/.test(withoutComments)) {
        caught = true;
      }

      expect(caught).toBe(true);
    }
  });

  it('allows our own confirm function declaration', () => {
    const allowed = 'export function confirm(options: ConfirmOptions): Promise<boolean> {';
    const withoutComments = stripComments(allowed);

    // Should not trigger bare confirm ban due to export function exemption
    const isBareConfirm = /(?<![\w.])confirm\s*\(/.test(withoutComments);
    const isExportFunction = /export\s+function\s+confirm\s*\(/.test(withoutComments);

    expect(isBareConfirm).toBe(true);
    expect(isExportFunction).toBe(true);
  });
});
