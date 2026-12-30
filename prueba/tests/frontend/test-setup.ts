import { afterAll, expect, vi } from 'vitest';

/** jsdom has no `ResizeObserver`, which the grid and its wrapper use. Nothing has a size there. */
class NoResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

globalThis.ResizeObserver ??= NoResizeObserver;

/* jsdom has no modal dialogs, and it does not scroll. */
window.scrollTo = () => undefined;
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
  this.dispatchEvent(new Event('close'));
};

/**
 * The test files share one page. jsdom draws its next frame with `setTimeout`, so a frame that was asked for under a
 * fake clock never comes, nor any later one, and the grid of another file stays empty.
 */
afterAll(async () => {
  expect(vi.isFakeTimers(), 'the clock of the tests is real again').toBe(false);
  const frame = new Promise((drawn) => requestAnimationFrame(() => drawn('a frame')));
  const late = new Promise((done) => setTimeout(() => done('no frame'), 1000));
  expect(await Promise.race([frame, late]), 'the page still draws').toBe('a frame');
});
