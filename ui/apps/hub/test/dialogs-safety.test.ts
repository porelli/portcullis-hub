/** The Hub app has no DOM alert, confirm or prompt (the kit's dialogs only). */
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { scanPackage } from '../../../packages/ui/test/ban-scanner';

describe('the Hub app’s own code', () => {
  it('no DOM alert, confirm or prompt', () => {
    expect(scanPackage(join(__dirname, '..'))).toEqual([]);
  }, 180_000);
});
