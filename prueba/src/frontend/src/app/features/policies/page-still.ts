/*
 * The page behind an open question stays where it is. Its scrollbar stays too: without it the page would get wider, and
 * it would be laid out and scrolled again. So the question stops what would scroll the page: the keys, the wheel and a
 * finger. What scrolls the question, and the zoom of the browser, go on.
 *
 * With a key or the wheel, the browser never scrolls: the question is scrolled here. A browser that had started to
 * scroll the question itself could go on with the page, without asking again whether to stop.
 */

/** How far an arrow key scrolls, and how much of the height a page key does. */
const ARROW_PX = 40;
const PAGE_SHARE = 0.875;

interface KeyScroll {
  /** Up is negative. The question has nothing to scroll sideways. */
  direction: number;
  distance: (box: HTMLElement) => number;
}

const arrow = () => ARROW_PX;
const page = (box: HTMLElement) => box.clientHeight * PAGE_SHARE;
const whole = (box: HTMLElement) => box.scrollHeight;

const KEYS: Record<string, KeyScroll> = {
  ArrowUp: { direction: -1, distance: arrow },
  ArrowDown: { direction: 1, distance: arrow },
  PageUp: { direction: -1, distance: page },
  PageDown: { direction: 1, distance: page },
  Home: { direction: -1, distance: whole },
  End: { direction: 1, distance: whole },
  ' ': { direction: 1, distance: page },
  ArrowLeft: { direction: 0, distance: arrow },
  ArrowRight: { direction: 0, distance: arrow },
};

/** Space presses a button. With these keys the browser goes back or forward, or to another tab. */
function isOfTheBrowser({ key, target, altKey, ctrlKey, metaKey }: KeyboardEvent): boolean {
  return (
    (key === ' ' && target instanceof HTMLButtonElement) ||
    ((altKey || metaKey) && (key === 'ArrowLeft' || key === 'ArrowRight')) ||
    (ctrlKey && key.startsWith('Page'))
  );
}

/** The dialog gets the events of what covers the page too. */
function isOutside(dialog: HTMLElement, x: number, y: number): boolean {
  const box = dialog.getBoundingClientRect();
  return x < box.left || x > box.right || y < box.top || y > box.bottom;
}

/**
 * The first box that scrolls, from the element outwards, that can go that way. A part of a pixel is left over at the end
 * with some sizes of the text.
 */
function withRoom(
  boxes: HTMLElement[],
  from: EventTarget | null,
  direction: number,
): HTMLElement | undefined {
  return boxes.find(
    (box) =>
      box.contains(from as Node | null) &&
      (direction < 0
        ? box.scrollTop > 0
        : direction > 0 && box.scrollHeight - box.clientHeight - box.scrollTop > 1),
  );
}

/** The question and its boxes that scroll, the inner ones first. */
interface Question {
  dialog: HTMLElement;
  boxes: () => HTMLElement[];
}

/** What is under the pointer or the finger: nothing of the question outside its box. */
function under(dialog: HTMLElement, event: Event, x: number, y: number): EventTarget | null {
  return isOutside(dialog, x, y) ? null : event.target;
}

function onWheel({ dialog, boxes }: Question, event: WheelEvent): void {
  // With one of these keys the wheel zooms.
  if (event.ctrlKey || event.metaKey) {
    return;
  }
  event.preventDefault();
  const from = under(dialog, event, event.clientX, event.clientY);
  const box = withRoom(boxes(), from, Math.sign(event.deltaY));
  if (box) {
    box.scrollTop += event.deltaY;
  }
}

function onKey({ boxes }: Question, event: KeyboardEvent): void {
  const key = KEYS[event.key];
  if (!key || isOfTheBrowser(event)) {
    return;
  }
  event.preventDefault();
  const direction = event.key === ' ' && event.shiftKey ? -1 : key.direction;
  const box = withRoom(boxes(), event.target, direction);
  if (box) {
    box.scrollTop += direction * key.distance(box);
  }
}

/**
 * A finger scrolls the question as the browser does it, which keeps it going after the finger is lifted. Two fingers
 * zoom, and one moves the view of a zoomed page.
 */
function onFinger({ dialog, boxes }: Question, event: TouchEvent, fingerY: number): void {
  if (event.touches.length > 1 || (window.visualViewport?.scale ?? 1) > 1 || !event.cancelable) {
    return;
  }
  const { clientX, clientY } = event.touches[0];
  const from = under(dialog, event, clientX, clientY);
  if (!withRoom(boxes(), from, Math.sign(fingerY - clientY))) {
    event.preventDefault();
  }
}

/**
 * Keeps the page still while the dialog is open, until the returned function is called. `boxes` gives the boxes of the
 * question that scroll, the inner ones first.
 *
 * The listeners are on the document: a browser does not always ask one on the dialog about what covers the page. They are
 * there also while the dialog is closed: a browser learns late of a new one, and did not ask it about the first turns of
 * the wheel after a question had opened.
 */
export function keepPageStill(dialog: HTMLDialogElement, boxes: () => HTMLElement[]): () => void {
  const question = { dialog, boxes };
  const listening = new AbortController();
  const options = { passive: false, signal: listening.signal };
  /** Where the finger was, to know which way it goes. */
  let fingerY = 0;
  const whileOpen =
    <E extends Event>(handle: (event: E) => void) =>
    (event: E) => {
      if (dialog.open) {
        handle(event);
      }
    };

  document.addEventListener(
    'wheel',
    whileOpen((event: WheelEvent) => onWheel(question, event)),
    options,
  );
  document.addEventListener(
    'keydown',
    whileOpen((event: KeyboardEvent) => onKey(question, event)),
    options,
  );
  document.addEventListener(
    'touchstart',
    whileOpen((event: TouchEvent) => {
      fingerY = event.touches[0].clientY;
    }),
    options,
  );
  document.addEventListener(
    'touchmove',
    whileOpen((event: TouchEvent) => {
      onFinger(question, event, fingerY);
      fingerY = event.touches[0].clientY;
    }),
    options,
  );

  return () => listening.abort();
}

/**
 * Gives the focus to an element without moving the page, if it is in sight: the browser would also scroll to one that is
 * only near an edge of the window.
 */
export function focusInPlace(element: HTMLElement): void {
  const box = element.getBoundingClientRect();
  element.focus({ preventScroll: box.top >= 0 && box.bottom <= window.innerHeight });
}
