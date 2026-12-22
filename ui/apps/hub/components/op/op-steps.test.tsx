import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, within, cleanup } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { OpSteps } from './op-steps';
import { failed, failedAfterSwitch, running, stopped } from './test-fixtures';

afterEach(cleanup);

// jsdom has no canvas: axe's colour-contrast rule can't run here.
const NO_CONTRAST = { rules: { 'color-contrast': { enabled: false } } };

describe('<OpSteps>', () => {
  it('a running step shows its percent as a progressbar and its detail text', () => {
    render(<OpSteps record={running()} app="firefly-iii" />);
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
    render(<OpSteps record={failedAfterSwitch()} app="gitea" />);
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
    const { container } = render(<OpSteps record={failedAfterSwitch()} app="gitea" />);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'gitea: not healthy within 10 min — rolled back: the previous state was put back.'
    );
    const details = container.querySelector('details')!;
    expect(details.querySelector('summary')).toHaveTextContent('Output');
    expect(details.querySelector('pre')).toHaveTextContent('Failed to initialize ORM engine');
  });

  it('a stopped step says where it stopped', () => {
    render(<OpSteps record={stopped()} app="firefly-iii" />);
    expect(screen.getByRole('list', { name: 'Steps' })).toHaveTextContent('Downloading the new images — stopped at 45%');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('notes a running op past the point of no return', () => {
    render(<OpSteps record={running({ point_of_no_return: true })} app="firefly-iii" />);
    expect(screen.getByText('past the point of no return — finishing')).toBeVisible();
  });

  it('passes axe (running and failed)', async () => {
    const { container, rerender } = render(<OpSteps record={running()} app="firefly-iii" />);
    expect((await axe(container, NO_CONTRAST)).violations).toEqual([]);
    rerender(<OpSteps record={failed()} app="firefly-iii" />);
    expect((await axe(container, NO_CONTRAST)).violations).toEqual([]);
  });
});
