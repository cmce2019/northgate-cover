/* The message or the field that an answer is about is in sight, also on a phone and with large text. */

/**
 * Gives the focus to an element, and only then scrolls to what has to be in sight, by default that same element, if it is
 * not whole in the window. These are two steps because `focus()` does not scroll to an element that already has the
 * focus, and in WebKit its scroll can be lost when the page gets taller at the same moment. It must not scroll by itself
 * either: the browser would also move the page for an element that is only near an edge of the window.
 */
export function focusInPlace(element: HTMLElement, around: HTMLElement = element): void {
  element.focus({ preventScroll: true });
  bringIntoSight(around);
}

/** Scrolls to an element only if it is not whole in the window, and leaves the focus where it is. */
export function bringIntoSight(element: HTMLElement): void {
  const { top, bottom, height } = element.getBoundingClientRect();
  if (top < 0 || bottom > window.innerHeight) {
    // What is higher than the room between the scroll paddings is cut by 'nearest', also if the window can hold it.
    const block = height > window.innerHeight - scrollPadding() ? 'center' : 'nearest';
    element.scrollIntoView({ block, behavior: 'instant' });
  }
}

/** How much of the height of the window the page keeps free when it scrolls to an element. */
function scrollPadding(): number {
  const { scrollPaddingTop, scrollPaddingBottom } = getComputedStyle(document.documentElement);
  // `auto` is no number, and keeps nothing free.
  return (Number.parseFloat(scrollPaddingTop) || 0) + (Number.parseFloat(scrollPaddingBottom) || 0);
}
