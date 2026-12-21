import { describe, it } from 'vitest';
import { execSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

describe('Lockfile integrity', () => {
  it('has resolved and integrity for every package, and exact version pins', () => {
    const scriptPath = join(__dirname, 'check-lockfile.mjs');

    // This will throw if the check fails (exit code 1)
    execSync(`node "${scriptPath}"`, {
      encoding: 'utf8',
      stdio: 'inherit',
      cwd: join(__dirname, '..')
    });
  });
});
