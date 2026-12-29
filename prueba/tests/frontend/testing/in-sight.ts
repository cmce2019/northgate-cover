/* For the tests of the page only: no code of the product. */

/**
 * Everything is above the window, so whatever has to be in sight is scrolled to. Returns what was. Call
 * `restoreTheWindow()` in `afterEach`, so that it is also undone after a failed test.
 */
export function aboveTheWindow(): Element[] {
  const scrolled: Element[] = [];
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    top: -100,
    bottom: -60,
    height: 40,
  } as DOMRect);
  // jsdom has no scrollIntoView.
  HTMLElement.prototype.scrollIntoView = function () {
    scrolled.push(this);
  };
  return scrolled;
}

export function restoreTheWindow(): void {
  vi.restoreAllMocks();
  delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
}
