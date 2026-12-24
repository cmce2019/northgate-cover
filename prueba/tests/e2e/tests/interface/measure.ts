import type {Page} from '@playwright/test';

export type Measured = {
  /** Pixels that the page itself scrolls to the side. */
  sideways: number;
  /** Texts and controls with a part that nobody can see, wherever the page and its boxes are scrolled. */
  hidden: string[];
  /** Pairs that are drawn one over the other. */
  overlaps: string[];
  /** Boxes that scroll to the side, where S18 does not accept it. What they hide is not in `hidden`, because they are scrolled first. */
  scrolled: string[];
};

/**
 * Looks at every text and control by its position, because a box can cut its content without having anything to scroll.
 * `inside` limits it to one element, and `scrollBoxes: false` leaves the boxes with a scroll of their own, such as the
 * grid, as they are, so what they hide counts as hidden. The text that a native `select` shows is not measured here: the browser draws it.
 */
export function measure(page: Page, {inside = 'body', scrollBoxes = true} = {}): Promise<Measured> {
  return page.evaluate(async ({inside, scrollBoxes}) => {
    type Box = {left: number; top: number; right: number; bottom: number};
    type Item = {element: Element; name: string; boxes: () => Box[]};
    const PIECE = 24;
    const CONTROLS = 'button, input, select, textarea';
    const root = document.querySelector(inside)!;
    const styles = new Map<Element, CSSStyleDeclaration>();
    const styleOf = (element: Element) => styles.get(element) ?? styles.set(element, getComputedStyle(element)).get(element)!;
    const ancestors = (element: Element): Element[] => (element.parentElement ? [element.parentElement, ...ancestors(element.parentElement)] : []);

    /** Only for a screen reader. */
    const unseen = (element: Element) => [element, ...ancestors(element)].some((one) => {
      const {width, height} = one.getBoundingClientRect();
      const {overflowX, clipPath, clip} = styleOf(one);
      return (overflowX !== 'visible' && width <= 1 && height <= 1) || clipPath === 'inset(50%)' || /^rect\((0|1)px,? (0|1)px/.test(clip);
    });
    const shown = (element: Element) =>
      element.checkVisibility({opacityProperty: true, visibilityProperty: true}) && !unseen(element);

    const items: Item[] = [];
    const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const text = texts.currentNode as Text;
      const parent = text.parentElement!;
      if (text.data.trim() && !parent.closest('script, style, option, title, noscript') && shown(parent)) {
        const range = document.createRange();
        range.selectNodeContents(text);
        items.push({
          element: parent,
          name: `"${text.data.trim().slice(0, 40)}"`,
          boxes: () => Array.from(range.getClientRects()).filter(({width, height}) => width > 0.5 && height > 0.5),
        });
      }
    }
    for (const control of root.querySelectorAll(CONTROLS)) {
      if (shown(control)) {
        const name = control.getAttribute('aria-label') ?? (control.textContent!.trim().slice(0, 40) || control.id);
        items.push({element: control, name: `${control.tagName.toLowerCase()} "${name}"`, boxes: () => [control.getBoundingClientRect()]});
      }
    }

    /** The part of each box that its content can use. The page is not one of them. */
    const clipsOf = new Map<Element, {box: Element; x: boolean; y: boolean}[]>();
    const viewportClips = new Set<Element>();
    for (const {element} of items) {
      const clips = [];
      for (const box of [element, ...ancestors(element)]) {
        if (box === document.body || box === document.documentElement) {
          break;
        }
        const {overflowX, overflowY, display, position} = styleOf(box);
        const isControl = box.matches('input, select, textarea');
        if (display !== 'inline' && display !== 'contents' && !isControl && (overflowX !== 'visible' || overflowY !== 'visible')) {
          clips.push({box, x: overflowX !== 'visible', y: overflowY !== 'visible'});
        }
        if (position === 'fixed') {
          viewportClips.add(element);
          break;
        }
      }
      clipsOf.set(element, clips);
    }
    const roomOf = (box: Element): Box => {
      const {left, top} = box.getBoundingClientRect();
      const [x, y] = [left + box.clientLeft, top + box.clientTop];
      return {left: x, top: y, right: x + box.clientWidth, bottom: y + box.clientHeight};
    };

    const paints = (element: Element) => {
      const {backgroundColor, backgroundImage} = styleOf(element);
      return !/^rgba\(.*, 0\)$|^transparent$|\/ 0\)$/.test(backgroundColor) || backgroundImage !== 'none'
        || element.matches(`${CONTROLS}, img, svg, canvas`);
    };
    const covered = (element: Element, x: number, y: number) => {
      for (const above of document.elementsFromPoint(x, y)) {
        if (above.contains(element) || element.contains(above)) {
          return false;
        }
        if (paints(above)) {
          return true;
        }
      }
      return false;
    };
    const visible = ({element}: Item, piece: Box) => {
      // The box of a letter is higher than what is drawn of it.
      const slack = Math.max(1, (piece.bottom - piece.top) * 0.12);
      const across = (room: Box) => piece.left >= room.left - 1 && piece.right <= room.right + 1;
      const down = (room: Box) => piece.top >= room.top - slack && piece.bottom <= room.bottom + slack;
      const viewport = {left: 0, top: 0, right: document.documentElement.clientWidth, bottom: innerHeight};
      const [x, y] = [(piece.left + piece.right) / 2, (piece.top + piece.bottom) / 2];
      return across(viewport) && down(viewport)
        && clipsOf.get(element)!.every((clip) => (!clip.x || across(roomOf(clip.box))) && (!clip.y || down(roomOf(clip.box))))
        && !covered(element, x, y);
    };
    /** Always the same number for an item, wherever the page is scrolled. */
    const piecesOf = (item: Item): Box[] => item.boxes().flatMap(({left, top, right, bottom}) => {
      const [columns, rows] = [Math.ceil((right - left) / PIECE), Math.ceil((bottom - top) / 200)];
      return Array.from({length: columns * rows}, (_, index) => {
        const [column, row] = [index % columns, Math.floor(index / columns)];
        return {
          left: left + column * PIECE, right: Math.min(right, left + (column + 1) * PIECE),
          top: top + row * 200, bottom: Math.min(bottom, top + (row + 1) * 200),
        };
      });
    });

    // Things that no click reaches, such as the label of a field, can cover something too.
    const reachable = new CSSStyleSheet();
    reachable.replaceSync('* { pointer-events: auto !important; }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, reachable];
    scrollTo(0, 0);

    // Before anything is scrolled: what two different elements draw in the same place.
    const overlaps: string[] = [];
    const clipped = (item: Item, other: Item): Box[] => {
      const rooms = clipsOf.get(item.element)!.filter(({box}) => !box.contains(other.element)).map((clip) => ({...clip, ...roomOf(clip.box)}));
      return item.boxes().map((box) => rooms.reduce((rest, room) => ({
        left: room.x ? Math.max(rest.left, room.left) : rest.left, right: room.x ? Math.min(rest.right, room.right) : rest.right,
        top: room.y ? Math.max(rest.top, room.top) : rest.top, bottom: room.y ? Math.min(rest.bottom, room.bottom) : rest.bottom,
      }), {left: box.left, top: box.top, right: box.right, bottom: box.bottom}));
    };
    items.forEach((one, index) => items.slice(index + 1).forEach((other) => {
      if (one.element.contains(other.element) || other.element.contains(one.element)) {
        return;
      }
      const crosses = clipped(one, other).some((a) => clipped(other, one).some((b) => {
        const wide = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const high = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        // Two lines of text may touch: the box of a letter is higher than what is drawn of it.
        return wide > 2 && high > 0.25 * Math.min(a.bottom - a.top, b.bottom - b.top);
      }));
      if (crosses) {
        overlaps.push(`${one.name} and ${other.name}`);
      }
    }));

    const page = document.scrollingElement!;
    const scrolls = (overflow: string) => overflow === 'auto' || overflow === 'scroll';
    const all = Array.from(root.querySelectorAll('*')).concat(root).filter((box) => box !== document.body
      && box !== document.documentElement && !box.matches('input, select, textarea'));
    const boxes = scrollBoxes ? all : [];
    const wider = (box: Element) => scrolls(styleOf(box).overflowX) && box.scrollWidth > box.clientWidth + 1;
    // The grid of a list, with the scrollbar that it draws itself, and the tables of a policy may scroll inside their box.
    // Nothing else may.
    const scrolled = all.filter((box) => wider(box) && !box.closest('ag-grid-angular') && !box.querySelector('ag-grid-angular, table'))
      .map((box) => `${box.tagName.toLowerCase()}.${box.className}: ${box.scrollWidth - box.clientWidth} px`);
    const wide = boxes.filter(wider);
    const high = boxes.filter((box) => scrolls(styleOf(box).overflowY) && box.scrollHeight > box.clientHeight + 1);
    const steps = (sizes: [number, number][]) => Math.max(1, ...sizes.map(([all, part]) => Math.ceil((all - part) / (part / 2)) + 1));
    const down = steps([[page.scrollHeight, innerHeight]]);
    const inner = steps(high.map((box) => [box.scrollHeight, box.clientHeight]));
    const across = steps(wide.map((box) => [box.scrollWidth, box.clientWidth]));
    const drawn = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));

    const pending = new Map(items.map((item) => [item, new Set(piecesOf(item).keys())]));
    for (let y = 0; y < down && pending.size; y++) {
      scrollTo(0, y * innerHeight / 2);
      for (let within = 0; within < inner && pending.size; within++) {
        high.forEach((box) => (box.scrollTop = within * box.clientHeight / 2));
        for (let x = 0; x < across && pending.size; x++) {
          wide.forEach((box) => (box.scrollLeft = x * box.clientWidth / 2));
          await drawn();
          for (const [item, missing] of pending) {
            const pieces = piecesOf(item);
            missing.forEach((index) => pieces[index] && visible(item, pieces[index]) && missing.delete(index));
            if (missing.size === 0) {
              pending.delete(item);
            }
          }
        }
      }
    }
    wide.forEach((box) => (box.scrollLeft = 0));
    high.forEach((box) => (box.scrollTop = 0));
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== reachable);

    scrollTo(10_000, 0);
    const sideways = Math.max(scrollX, page.scrollWidth - page.clientWidth);
    scrollTo(0, 0);
    return {sideways, hidden: Array.from(pending.keys(), ({name}) => name), overlaps, scrolled};
  }, {inside, scrollBoxes});
}
