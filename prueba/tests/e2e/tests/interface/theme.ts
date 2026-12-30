import {type Locator} from '@playwright/test';

/** The text that an eye sees, with one space between its parts. A text only for a screen reader is not in it. */
export function seen(around: Locator): Promise<string> {
  return around.evaluate((element) => {
    const found: string[] = [];
    const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const parent = texts.currentNode.parentElement!;
      let hidden = !parent.checkVisibility({visibilityProperty: true, opacityProperty: true});
      for (let one: Element | null = parent; one && !hidden; one = one.parentElement) {
        const {width, height} = one.getBoundingClientRect();
        const {overflowX, clipPath} = getComputedStyle(one);
        hidden = (overflowX !== 'visible' && width <= 1 && height <= 1) || clipPath === 'inset(50%)';
      }
      if (!hidden && texts.currentNode.textContent!.trim()) {
        found.push(texts.currentNode.textContent!.trim());
      }
    }
    return found.join(' ').replace(/\s+/g, ' ');
  });
}
