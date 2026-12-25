/**
 * Plan 7c Task 5: <OpOutcome> (the old opResultHtml; the mockup's done
 * and failed frames): an ok op as a success note with its snapshot, a
 * failed one as a danger note with the snapshot line, the hint, "Rolled
 * back." and the output folded; a failure never reads as a success.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { AXE_RULES } from '../../../test/test-render';
import { OpOutcome } from './op-outcome';
import { SNAPSHOT, assignRecord } from './test-helpers';

afterEach(() => cleanup());

describe('<OpOutcome>', () => {
  it('ok and failed results: snapshot, hint, rolled back, output folded, warnings', async () => {
    const ok = render(
      <OpOutcome
        record={assignRecord({
          ok: true,
          running: false,
          result: { entries: '1284', add: '1', remove: '0', snapshot: SNAPSHOT },
          warnings: ['mealie was not running: it starts with the folder next time.'],
        })}
      />
    );
    const res = ok.container.querySelector('[data-fd-result]')!;
    expect(res.getAttribute('data-fd-result')).toBe('ok');
    expect(res.querySelector('[role="status"]')!.textContent).toBe(
      `Verified: 0 entries differ. 1,284 entries changed, 1 use added, 0 removed. Snapshot ${SNAPSHOT} can undo it.`
    );
    expect(res.querySelector('code')!.textContent).toBe(SNAPSHOT);
    expect(res.querySelector('[role="alert"]')).toBeNull();
    expect(res.textContent).toContain('mealie was not running');
    expect((await axe(ok.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    const failed = render(
      <OpOutcome
        record={assignRecord({
          running: false,
          ok: false,
          error: 'setfacl: /srv/photos/2019: Operation not supported',
          rolled_back: true,
          hint: 'The filesystem has no ACLs: mount it with acl.',
          output: 'setfacl -R -m d:g:60001:rwx /srv/photos\nsetfacl: /srv/photos/2019: Operation not supported',
          result: { snapshot: SNAPSHOT },
        })}
      />
    );
    const f = failed.container.querySelector('[data-fd-result]')!;
    expect(f.getAttribute('data-fd-result')).toBe('failed');
    const alert = f.querySelector('[role="alert"]')!;
    expect(alert.querySelector('b')!.textContent).toBe('apply failed');
    expect(alert.textContent).toContain('apply failed: setfacl: /srv/photos/2019: Operation not supported. Rolled back.');
    expect(alert.querySelector('[data-fd-snapshot]')!.textContent).toBe(`Permissions snapshot ${SNAPSHOT} was saved before anything changed.`);
    expect(alert.textContent).toContain('The filesystem has no ACLs: mount it with acl.');
    expect(f.querySelector('[role="status"]')).toBeNull();
    expect(f.textContent).not.toContain('Verified');
    const details = f.querySelector('details')!;
    expect(details.open).toBe(false);
    expect(details.querySelector('summary')!.textContent).toBe('Output');
    expect(details.querySelector('pre')!.textContent).toBe(
      'setfacl -R -m d:g:60001:rwx /srv/photos\nsetfacl: /srv/photos/2019: Operation not supported'
    );
    expect((await axe(failed.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // No error text, no snapshot: the op's word only.
    const bare = render(<OpOutcome record={assignRecord({ running: false, ok: false })} />);
    expect(bare.container.querySelector('[role="alert"]')!.textContent).toBe('apply failed.');
    expect(bare.container.querySelector('[data-fd-snapshot]')).toBeNull();
    // A record still running is no success either.
    cleanup();
    const running = render(<OpOutcome record={assignRecord({ ok: true, running: true })} />);
    expect(running.container.querySelector('[data-fd-result]')!.getAttribute('data-fd-result')).toBe('failed');
  });
});
