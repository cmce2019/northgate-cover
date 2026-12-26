import {expect, type Locator, type Page} from '@playwright/test';
import {settled} from './pages';

/* Where a person sees an element after an answer, and where the page was before. For the pages of a policy (S25, S28) and of a quote (S29). */

/**
 * Where the top of the element with the focus is in the window, from the heights of both, when the agent presses Enter. Without a number, the
 * page is at its end.
 */
export type TopIn = (window: number, element: number) => number | undefined;

export const IN_THE_MIDDLE: TopIn = (window, element) => (window - element) / 2;
export const NEAR_THE_LOWER_EDGE: TopIn = (window, element) => window - element - 46;
export const NEAR_THE_UPPER_EDGE: TopIn = () => 4;
/** For a page that is too short to bring the element higher. */
export const AT_THE_END: TopIn = () => undefined;

/** How many px of the box of an element are outside the window. */
export const outside = (element: Element) => {
  const {top, bottom, left, right} = element.getBoundingClientRect();
  return {above: Math.max(0, -top), below: Math.max(0, bottom - innerHeight), beside: Math.max(0, -left, right - innerWidth)};
};
export const WHOLE = {above: 0, below: 0, beside: 0};

/**
 * No person's browser does this. Chromium shows the message by itself, but in WebKit the scroll of `focus()` can be lost when the page
 * changes its height at the same moment. Here it is always lost. A page that scrolls in a step of its own does not notice it.
 */
export async function loseTheScrollOfFocus(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const focus = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function (options) {
      focus.call(this, {...options, preventScroll: true});
    };
  });
}

/** Puts an element at a place in the window without the focus, and returns where the page is then. */
export async function scrollTo(element: Locator, topIn: TopIn): Promise<number> {
  const {top, height} = await element.evaluate((one) => {
    const box = one.getBoundingClientRect();
    return {top: box.top, height: box.height};
  });
  const wanted = topIn(element.page().viewportSize()!.height, height);
  await element.page().evaluate((by) => scrollBy({top: by ?? document.documentElement.scrollHeight, behavior: 'instant'}),
    wanted === undefined ? undefined : top - wanted);
  await settled(element.page());
  const now = await element.evaluate((one) => ({top: one.getBoundingClientRect().top, scrollY}));
  if (wanted !== undefined) {
    expect(Math.abs(now.top - wanted), 'the page can be scrolled to this place').toBeLessThanOrEqual(1);
  }
  return now.scrollY;
}

/** Puts the focus on the sender without moving the page, scrolls it, or another element, to its place and presses Enter. */
export async function pressEnterAt(sender: Locator, topIn: TopIn, placed = sender): Promise<void> {
  await sender.evaluate((element: HTMLElement) => element.focus({preventScroll: true}));
  await scrollTo(placed, topIn);
  await expect(sender).toBeFocused();
  await sender.page().keyboard.press('Enter');
}

/** The focus is on this element, on something in it or on something around it. */
export const hasFocus = (element: Element): boolean => {
  const active = document.activeElement;
  return active !== document.body && !!active && (active.contains(element) || element.contains(active));
};

/** Counts how often a screen reader is told of something: a text that comes into the page, or changes, in an element that announces it. */
export async function countAnnounced(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const LIVE = '[role=alert], [role=status], [role=log], [aria-live]:not([aria-live=off])';
    const told: string[] = [];
    Object.assign(window, {told});
    new MutationObserver((changes) => {
      // An element that comes in several steps before the browser draws it is told once.
      const now = new Set<Element>();
      for (const {type, target, addedNodes} of changes) {
        const around = (target instanceof Element ? target : target.parentElement)?.closest(LIVE);
        if (around && (type === 'characterData' || addedNodes.length > 0)) {
          now.add(around);
        }
        for (const node of addedNodes) {
          if (node instanceof Element) {
            [node, ...node.querySelectorAll('*')].filter((one) => one.matches(LIVE)).forEach((one) => now.add(one));
          }
        }
      }
      told.push(...[...now].map((one) => one.textContent!.trim()).filter(Boolean));
    }).observe(document.documentElement, {childList: true, subtree: true, characterData: true});
  });
  return () => page.evaluate(() => (window as unknown as {told: string[]}).told);
}
