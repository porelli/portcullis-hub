import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, within, cleanup, fireEvent } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { OpSteps } from './op-steps';
import { at, failed, failedAfterSwitch, onWorker, running, settingUp, setupPortFailed, stopped, updated } from './test-fixtures';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

afterEach(cleanup);

// jsdom has no canvas: axe's colour-contrast rule can't run here.
const NO_CONTRAST = { rules: { 'color-contrast': { enabled: false } } };

describe('<OpSteps>', () => {
  it('a running step shows its percent as a progressbar and its detail text', () => {
    // Without images, the step's detail text shows as it is.
    const r = running();
    r.steps = r.steps!.map((s) => (s.key === 'pull' ? { ...s, images: undefined } : s));
    render(<OpSteps record={r} />);
    const steps = screen.getByRole('list', { name: 'Steps' });
    const items = within(steps).getAllByRole('listitem');
    expect(items).toHaveLength(8);
    const pull = items[1]!;
    expect(pull).toHaveTextContent('running: Downloading the new images');
    expect(pull).toHaveTextContent('45%');
    const bar = within(pull).getByRole('progressbar', { name: 'Downloading the new images' });
    expect(bar).toHaveAttribute('aria-valuenow', '45');
    expect(bar).toHaveAttribute('aria-valuemin', '0');
    expect(bar).toHaveAttribute('aria-valuemax', '100');
    expect(pull).toHaveTextContent('pulling 3 images');
    // A done step: its state in words and how long it took.
    expect(items[0]).toHaveTextContent('done: Checking that the update can run');
    expect(items[0]).toHaveTextContent('2s');
    // A waiting step of a running op is just waiting.
    expect(items[2]).toHaveTextContent('waiting: Stopping the app and backing it up');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('undo steps are grouped under Undo', () => {
    render(<OpSteps record={failedAfterSwitch()} />);
    const forward = screen.getByRole('list', { name: 'Steps' });
    const undo = screen.getByRole('list', { name: 'Undo steps' });
    expect(within(forward).getAllByRole('listitem')).toHaveLength(7);
    expect(within(undo).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringContaining('Putting the previous template version back'),
      expect.stringContaining("Restoring the app's data from the backup"),
      expect.stringContaining('Starting the app on its previous version'),
    ]);
    expect(screen.getByText('Undo')).toBeVisible();
    // No undo step is among the forward ones.
    expect(forward).not.toHaveTextContent('Putting the previous template version back');
    // States in words: undone and failed are spelled out, a step not run says so.
    expect(forward).toHaveTextContent('Switching to the new template version — undone');
    expect(forward).toHaveTextContent('Waiting for the app to be healthy — failed');
    expect(forward).toHaveTextContent('gitea: not healthy within 10 min');
    expect(forward).toHaveTextContent("Checking the app (its health and the template's checks) — not run");
  });

  it("the record's error is an alert, its output a details titled Output", () => {
    const { container } = render(<OpSteps record={failedAfterSwitch()} />);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'gitea: not healthy within 10 min — rolled back: the previous state was put back.'
    );
    const details = container.querySelector('details')!;
    expect(details.querySelector('summary')).toHaveTextContent('Output');
    expect(details.querySelector('pre')).toHaveTextContent('Failed to initialize ORM engine');
  });

  it('a stopped step says where it stopped', () => {
    render(<OpSteps record={stopped()} />);
    expect(screen.getByRole('list', { name: 'Steps' })).toHaveTextContent('Downloading the new images — stopped at 45%');
    expect(screen.queryByRole('alert')).toBeNull();
    // A stopped pull keeps its image lines, without bars.
    const imgs = screen.getByRole('list', { name: 'Images of Downloading the new images' });
    expect(within(imgs).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'docker.io/fireflyiii/core:version-6.7.18312 of 690 MB',
      'docker.io/fireflyiii/data-importer:version-1.8.2done',
    ]);
    expect(screen.queryByRole('progressbar')).toBeNull();
    // Six not-run steps: the first, then the other five folded.
    const top = Array.from(screen.getByRole('list', { name: 'Steps' }).children);
    expect(top.map((li) => li.textContent)).toEqual([
      expect.stringContaining('Checking that the update can run'),
      expect.stringContaining('Downloading the new images — stopped at 45%'),
      expect.stringContaining('Stopping the app and backing it up — not run'),
      '… 5 more steps, not run',
    ]);
  });

  it('a stopped op shows its warnings but no result', () => {
    render(<OpSteps record={{ ...stopped(), result: { backup: 'x.tar.zst' }, warnings: ['kept the old network'] }} />);
    expect(screen.getByRole('list', { name: 'Warnings' })).toHaveTextContent('kept the old network');
    expect(screen.queryByText('Automatic backup')).toBeNull();
  });

  it('a done pull step shows its time, not its images', () => {
    const r = updated();
    const pull = r.steps!.find((s) => s.key === 'pull')!;
    expect(pull.images).toHaveLength(3);
    const { container } = render(<OpSteps record={r} />);
    const li = container.querySelector('[data-opp-step="pull"]')!;
    expect(li).toHaveTextContent('done: Downloading the new images');
    expect(li).toHaveTextContent('24s');
    expect(screen.queryByRole('list', { name: /^Images of/ })).toBeNull();
    expect(li).not.toHaveTextContent('docker.io');
  });

  it('renders per-image lines', () => {
    const { container } = render(<OpSteps record={running()} />);
    const pull = container.querySelector('[data-opp-step="pull"]')!;
    const imgs = within(pull as HTMLElement).getByRole('list', { name: 'Images of Downloading the new images' });
    const lines = within(imgs).getAllByRole('listitem');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toHaveTextContent('docker.io/fireflyiii/core:version-6.7.18');
    expect(lines[0]).toHaveTextContent('312 of 690 MB');
    expect(lines[1]).toHaveTextContent('done');
    expect(lines[2]).toHaveTextContent('waiting');
    expect(within(lines[0]!).getByText('docker.io/fireflyiii/core:version-6.7.18').tagName).toBe('CODE');
    // The pulling image's own thin bar, at 312/690 = 45 %.
    const bar = within(lines[0]!).getByRole('progressbar', { name: 'Downloading docker.io/fireflyiii/core:version-6.7.18' });
    expect(bar).toHaveAttribute('aria-valuenow', '45');
    expect(within(lines[1]!).queryByRole('progressbar')).toBeNull();
    expect(within(lines[2]!).queryByRole('progressbar')).toBeNull();
    expect(within(lines[2]!).getByText('waiting')).toHaveClass('text-text-muted');
    // The image lines stand in for the detail text.
    expect(pull).not.toHaveTextContent('pulling 3 images');
  });

  it('never carries the data-upd-now marker (the page row does)', () => {
    const { container } = render(<OpSteps record={running()} />);
    expect(container.querySelector('[data-opp-step="pull"]')).toBeTruthy();
    expect(container.querySelector('[data-upd-now]')).toBeNull();
  });

  it('an unknown step state shows a help icon and the raw word, never waiting', () => {
    const r = updated();
    r.steps = [{ key: 'odd', label: 'An odd step', state: 'melting' } as unknown as NonNullable<typeof r.steps>[number]];
    const { container } = render(<OpSteps record={r} />);
    const li = container.querySelector('[data-opp-step="odd"]')!;
    expect(li).toHaveTextContent('An odd step — unknown state: melting');
    expect(li).not.toHaveTextContent('not run');
    expect(li).not.toHaveTextContent('waiting');
    expect(li.querySelector('svg')).toHaveClass('lucide-circle-help');
  });

  it('waiting for the worker is amber with a clock', () => {
    render(<OpSteps record={onWorker()} />);
    const imgs = screen.getByRole('list', { name: 'Images of Downloading the new images' });
    const line = within(imgs).getAllByRole('listitem')[1]!;
    expect(line).toHaveTextContent('ghcr.io/linuxserver/ffmpeg:7.1.2');
    const words = within(line).getByText('waiting for the worker');
    // The words are amber (the AA warn text shade), the clock with them.
    expect(words).toHaveClass('text-warn-text');
    const clock = words.querySelector('svg')!;
    expect(clock).toHaveClass('lucide-clock');
    expect(clock).toHaveAttribute('aria-hidden', 'true');
    // Only the backoff line has a clock.
    expect(imgs.querySelectorAll('svg.lucide-clock')).toHaveLength(1);
  });

  it('failed / cancelled show their words', () => {
    render(<OpSteps record={failed()} />);
    const imgs = screen.getByRole('list', { name: 'Images of Downloading the new images' });
    const lines = within(imgs).getAllByRole('listitem');
    expect(within(lines[0]!).getByText('failed')).toHaveClass('text-danger-text');
    expect(lines[1]).toHaveTextContent('done');
    expect(within(lines[2]!).getByText('cancelled')).toHaveClass('text-text-muted');
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('a long image ref truncates with a title', () => {
    const head = 'registry.example.org/';
    const tail = '/core:version-6.7.18';
    const long = head + 'a'.repeat(140 - head.length - tail.length) + tail;
    expect(long).toHaveLength(140);
    const r = running();
    r.steps = r.steps!.map((s) =>
      s.key === 'pull' ? { ...s, images: [{ ref: long, state: 'pulling', done: 1, total: 2_000_000, sized: true }] } : s
    );
    render(<OpSteps record={r} />);
    const name = screen.getByText(long);
    expect(name).toHaveClass('truncate');
    expect(name).toHaveClass('min-w-0');
    expect(name).toHaveAttribute('title', long);
  });

  it('volume lines with of / done / copied', async () => {
    const GiB = 1024 ** 3;
    const MiB = 1024 ** 2;
    const long = 'pc-nextcloud-family_' + 'x'.repeat(120);
    const r = running({
      op: 'restore',
      steps: [
        {
          key: 'volumes',
          label: 'Copy the volumes',
          state: 'running',
          percent: 62,
          detail: '1.6 GiB of 2.4 GiB written',
          volumes: [
            { volume: 'pc-nextcloud-family_data', done_bytes: 1.4 * GiB, total_bytes: 2.2 * GiB },
            { volume: 'pc-nextcloud-family_db', done_bytes: 180 * MiB, total_bytes: 180 * MiB },
            { volume: 'pc-nextcloud-family_cache', done_bytes: 48 * MiB, total_bytes: 0 },
            // A backup's tar stream can pass the allocated size: clamped.
            { volume: long, done_bytes: 2.3 * GiB, total_bytes: 2.2 * GiB },
          ],
        },
      ],
    });
    const { container } = render(<OpSteps record={r} />);
    const vols = screen.getByRole('list', { name: 'Volumes of Copy the volumes' });
    const items = within(vols).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([
      'pc-nextcloud-family_data1.4 of 2.2 GiB',
      'pc-nextcloud-family_dbdone · 180.0 MiB',
      'pc-nextcloud-family_cache48.0 MiB copied',
      long + '2.2 of 2.2 GiB',
    ]);
    // The volume is mono, truncated with its title.
    const name = within(items[3]!).getByText(long);
    expect(name.tagName).toBe('CODE');
    expect(name).toHaveClass('truncate');
    expect(name).toHaveAttribute('title', long);
    // A bar only when the total is known and not reached; never past 100 %.
    expect(within(items[0]!).getByRole('progressbar', { name: 'Copying pc-nextcloud-family_data' })).toHaveAttribute(
      'aria-valuenow',
      '64'
    );
    expect(within(items[1]!).queryByRole('progressbar')).toBeNull();
    expect(within(items[2]!).queryByRole('progressbar')).toBeNull();
    expect(within(items[3]!).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
    // The volume lines stand in for the detail text.
    expect(container).not.toHaveTextContent('1.6 GiB of 2.4 GiB written');
    expect((await axe(container, NO_CONTRAST)).violations).toEqual([]);

    // A done step shows its time, not its volumes.
    cleanup();
    const d = running({
      steps: [
        {
          key: 'volume:data',
          label: 'Copy data',
          state: 'done',
          started_at: at(14, 21),
          ended_at: at(14, 21, 30),
          volumes: [{ volume: 'pc-x_data', done_bytes: 5, total_bytes: 5 }],
        },
      ],
    });
    render(<OpSteps record={d} />);
    expect(screen.queryByRole('list', { name: 'Volumes of Copy data' })).toBeNull();
  });

  it('an ended op folds its not-run steps after the first', () => {
    render(<OpSteps record={failed()} />);
    const steps = screen.getByRole('list', { name: 'Steps' });
    const top = Array.from(steps.children);
    expect(top.map((li) => li.textContent)).toEqual([
      expect.stringContaining('Checking that the update can run'),
      expect.stringContaining('Downloading the new images — failed'),
      expect.stringContaining('Stopping the app and backing it up — not run'),
      '… 5 more steps, not run',
    ]);
    const toggle = screen.getByRole('button', { name: '… 5 more steps, not run' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    // A standalone control: the 44 px touch target.
    expect(toggle.style.minHeight).toBe('var(--pc-touch)');
    expect(toggle).toHaveClass('inline-flex', 'items-center');
    const folded = document.getElementById(toggle.getAttribute('aria-controls')!)!;
    expect(folded).not.toBeVisible();
    toggle.focus();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveFocus();
    expect(folded).toBeVisible();
    expect(within(folded).getAllByRole('listitem')).toHaveLength(5);
    expect(steps).toHaveTextContent('Finishing — not run');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveFocus();
    expect(folded).not.toBeVisible();
    expect(steps).not.toHaveTextContent('Finishing — not run');
    // A running op never folds.
    cleanup();
    render(<OpSteps record={running()} />);
    expect(screen.queryByRole('button', { name: /more steps/ })).toBeNull();
  });

  it('an op that ended ok lists its result and warnings', () => {
    const { container } = render(<OpSteps record={updated()} />);
    const result = container.querySelector('dl[aria-label="Result"]')!;
    expect(Array.from(result.querySelectorAll('dt')).map((d) => d.textContent)).toEqual(['Automatic backup', 'Instance']);
    expect(within(result as HTMLElement).getByText('firefly-iii-20261222-142102-update.tar.zst').tagName).toBe('CODE');
    expect(within(screen.getByRole('list', { name: 'Warnings' })).getByRole('listitem')).toHaveTextContent(
      'firefly-iii: the template dropped the setting SMTP_PORT'
    );
    expect(screen.getByText('Warnings')).toBeVisible();
    expect(container.querySelector('[data-upd-now]')).toBeNull();
    // A failed op shows neither.
    cleanup();
    render(<OpSteps record={{ ...failed(), result: { backup: 'x' }, warnings: ['w'] }} />);
    expect(screen.queryByRole('list', { name: 'Warnings' })).toBeNull();
    expect(screen.queryByText('Automatic backup')).toBeNull();
  });

  it('notes a running op past the point of no return', () => {
    render(<OpSteps record={running({ point_of_no_return: true })} />);
    expect(screen.getByText('past the point of no return — finishing')).toBeVisible();
  });

  it('a setup shows per-image lines', () => {
    const { container } = render(<OpSteps record={settingUp()} />);
    const pull = container.querySelector('[data-opp-step="enable:images"]')!;
    expect(pull).toHaveTextContent('running: Downloading the images');
    expect(pull).toHaveTextContent('61%');
    const imgs = within(pull as HTMLElement).getByRole('list', { name: 'Images of Downloading the images' });
    expect(within(imgs).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'docker.io/library/nextcloud:30-apache402 of 660 MB',
      'docker.io/collabora/code:24.04done',
      'docker.io/library/postgres:17waiting',
    ]);
  });

  it('enable undo note under Undo', () => {
    const note = 'Only what this enable created is undone. Images already downloaded are kept.';
    const stopping = {
      ...running({ stopping: true, stopped_at: running().at, stopped_by: 'admin@example.org' }),
      op: 'enable',
      steps: [
        { key: 'images', label: 'Downloading images', state: 'stopped' as const },
        { key: 'undo:down', label: 'Removing the containers', state: 'running' as const },
      ],
    };
    const { container, rerender } = render(<OpSteps record={stopping} />);
    const undo = screen.getByRole('list', { name: 'Undo steps' });
    const noteEl = screen.getByText(note);
    // Under the Undo heading, before its steps.
    expect(noteEl.compareDocumentPosition(screen.getByText('Undo')) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(noteEl.compareDocumentPosition(undo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Another op's undo has no such note.
    rerender(<OpSteps record={{ ...stopping, op: 'restart' }} />);
    expect(container).not.toHaveTextContent(note);
  });

  it('each phase note', () => {
    const at = running().at;
    // Running, past the point of no return.
    const { container, rerender } = render(<OpSteps record={running({ point_of_no_return: true })} />);
    expect(container).toHaveTextContent('past the point of no return — finishing');
    // Running, no longer stoppable.
    rerender(<OpSteps record={running({ stoppable: false })} />);
    expect(container).toHaveTextContent("finishing — it can't be stopped any more");
    // Stopping, the containers taken down and no volume removed.
    rerender(
      <OpSteps
        record={{
          ...setupPortFailed(),
          running: true,
          stopping: true,
          stopped_at: at,
          steps: [{ key: 'undo:down', label: 'Removing the containers', state: 'running' }],
        }}
      />
    );
    expect(container).toHaveTextContent('Stopping: the containers are removed, the volumes kept.');
    // Ended ok after a Stop was asked.
    rerender(<OpSteps record={{ ...updated(), stopped_by: 'admin@example.org' }} />);
    expect(container).toHaveTextContent('finished before Stop took effect');
    rerender(<OpSteps record={updated()} stopSent />);
    expect(container).toHaveTextContent('finished before Stop took effect');
    // Interrupted, stoppable.
    rerender(<OpSteps record={{ ...failed(), interrupted: true, stoppable: true }} />);
    expect(container).toHaveTextContent('interrupted: the Hub stopped while this ran. Stop undoes what it did.');
    // The record is gone.
    rerender(<OpSteps record={{ ...failed(), error: undefined }} gone />);
    expect(container).toHaveTextContent(
      "The Hub no longer keeps this operation's record (it keeps the last 20 per app): its outcome can't be read. Check the app to see where it stands."
    );
    // The undo failed, Stop again retries.
    rerender(
      <OpSteps
        record={{
          ...setupPortFailed(),
          stopped_at: at,
          stoppable: true,
          error: 'compose down: boom',
          steps: [{ key: 'undo:down', label: 'Removing the containers', state: 'failed', detail: 'compose down: boom' }],
        }}
      />
    );
    expect(container).toHaveTextContent('Not undone yet: Removing the containers. Stop again retries what is left.');
    // An ok result: its label and value.
    rerender(<OpSteps record={{ ...updated(), result: { backup: 'nextcloud-family/2026-12-22T0741.tar.zst' }, warnings: [] }} />);
    expect(container).toHaveTextContent('Automatic backupnextcloud-family/2026-12-22T0741.tar.zst');
  });

  it('the hint and a long output: the hint wraps, the output scrolls in its details', () => {
    const output = Array.from({ length: 200 }, (_, i) => `line ${i} `.repeat(20)).join('\n');
    const { container } = render(<OpSteps record={{ ...setupPortFailed(), output }} instance="nextcloud-family" />);
    expect(container).toHaveTextContent('Port 9980 is used by another app.');
    expect(container.querySelector('[data-open-ports="nextcloud-family"]')).toHaveTextContent('Open Settings');
    const pre = container.querySelector('details pre')!;
    expect(pre.className).toMatch(/overflow-auto/);
    expect(pre.className).toMatch(/max-h-64/);
  });

  it('passes axe (running, failed, on a worker, ended ok)', async () => {
    const { container, rerender } = render(<OpSteps record={running()} />);
    expect((await axe(container, NO_CONTRAST)).violations).toEqual([]);
    rerender(<OpSteps record={failed()} />);
    expect((await axe(container, NO_CONTRAST)).violations).toEqual([]);
    rerender(<OpSteps record={onWorker()} />);
    expect((await axe(container, NO_CONTRAST)).violations).toEqual([]);
    rerender(<OpSteps record={updated()} />);
    expect((await axe(container, NO_CONTRAST)).violations).toEqual([]);
  });
});
