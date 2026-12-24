/** jsdom has no `ResizeObserver`, which the grid and its wrapper use. Nothing has a size there. */
class NoResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

globalThis.ResizeObserver ??= NoResizeObserver;
