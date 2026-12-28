import {expect, type Locator, type Page} from '@playwright/test';

/** The colours of the measures of S22. */
export const COLOUR = {
  page: '#f4f4f9', text: '#1a1b1f', secondary: '#44474e', header: '#002f65', logo: '#a9c7ff', white: '#ffffff', card: '#d5d6de',
  main: '#005cbb', danger: '#ba1a1a', field: '#74777f', tableHeader: '#f0f1f7',
};

export type LabelLook = {background: string; text: string; border: string};
const BLUE = {background: '#d7e3ff', text: '#00458f', border: '#a9c0ee'};
const GREY = {background: '#e3e2e6', text: '#3a3c42', border: '#b9bac1'};
const PLAIN = {background: '#ffffff', text: '#44474e', border: '#74777f'};
/** Each text has one look, on every page. */
export const LABELS: Record<string, LabelLook> = {
  Active: BLUE, Issued: BLUE, 'In force': BLUE,
  Ready: {background: '#dff3e6', text: '#0b3d22', border: '#86bf9b'},
  'Waiting for review': {background: '#ffdf9b', text: '#4a3500', border: '#d9ae4e'},
  Rejected: {background: '#ffdad6', text: '#8c0009', border: '#e9a59e'},
  'Start date passed': GREY, Cancelled: GREY, 'Not in force': GREY, Reversed: GREY,
  Expired: PLAIN, Scheduled: PLAIN,
};

export type Look = {
  colour: string; background: string; fontSize: number; bold: boolean; borderColour: string; borderWidth: number; radius: number;
  paddingLeft: number; x: number; y: number; width: number; height: number; right: number; bottom: number;
};

/**
 * What the browser calculates for an element. Its background is the one that is seen behind it, also from an element around it.
 * Colours are `#rrggbb`, sizes are pixels.
 */
export function look(element: Locator): Promise<Look> {
  return element.evaluate((one) => {
    const context = new OffscreenCanvas(1, 1).getContext('2d', {willReadFrequently: true})!;
    const channels = (colour: string) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = colour;
      context.fillRect(0, 0, 1, 1);
      return Array.from(context.getImageData(0, 0, 1, 1).data);
    };
    const hex = (colour: string) => {
      const [red, green, blue, alpha] = channels(colour);
      const text = [red, green, blue].map((value) => value.toString(16).padStart(2, '0')).join('');
      return alpha === 255 ? `#${text}` : `#${text}, alpha ${alpha}`;
    };
    const behind = (from: Element | null): string => {
      if (!from) {
        return '#ffffff';
      }
      const {backgroundColor} = getComputedStyle(from);
      return channels(backgroundColor)[3] === 0 ? behind(from.parentElement) : hex(backgroundColor);
    };
    const style = getComputedStyle(one);
    // Columns can end at a part of a pixel, which is only how the browser divides the room.
    const tenth = (value: number) => Math.round(value * 10) / 10;
    const box = one.getBoundingClientRect();
    const [x, y, width, height, right, bottom] = [box.x, box.y, box.width, box.height, box.right, box.bottom].map(tenth);
    return {
      colour: hex(style.color), background: behind(one), fontSize: Number.parseFloat(style.fontSize), bold: Number(style.fontWeight) >= 700,
      borderColour: hex(style.borderTopColor), borderWidth: Number.parseFloat(style.borderTopWidth), radius: Number.parseFloat(style.borderTopLeftRadius),
      paddingLeft: Number.parseFloat(style.paddingLeft), x, y, width, height, right, bottom,
    };
  });
}

/** Waits for the values, because a colour can still be changing. */
export async function expectLook(element: Locator, expected: Partial<Look>, name: string): Promise<void> {
  await expect(element, name).toBeVisible();
  await expect.poll(async () => {
    const now = await look(element);
    return Object.fromEntries((Object.keys(expected) as (keyof Look)[]).map((key) => [key, now[key]]));
  }, name).toEqual(expected);
}

/** The look of the label with this text. The text may have elements around it, and the label is the one that has a border. */
export async function labelLook(text: Locator): Promise<LabelLook> {
  await expect(text).toBeVisible();
  const label = await text.evaluateHandle((element) => {
    for (let one: Element | null = element; one && !one.matches('td, th, main, [role=gridcell]'); one = one.parentElement) {
      if (Number.parseFloat(getComputedStyle(one).borderTopWidth) > 0) {
        return one;
      }
    }
    throw new Error(`"${element.textContent}" has no label around it`);
  });
  await label.evaluate((element) => element.setAttribute('data-label-look', ''));
  const {background, borderColour} = await look(text.page().locator('[data-label-look]'));
  await label.evaluate((element) => element.removeAttribute('data-label-look'));
  return {background, text: (await look(text)).colour, border: borderColour};
}

/** The card around an element: the nearest box with a border and round corners of 12 px at 100%. */
export function cardOf(element: Locator): Locator {
  return element.locator('xpath=ancestor-or-self::*').and(element.page().locator('[data-card]')).last();
}

/** Marks every card, so that `cardOf` finds them. Call it after the page changed. */
export async function markCards(page: Page): Promise<void> {
  await page.evaluate(() => {
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    document.querySelectorAll('[data-card]').forEach((card) => card.removeAttribute('data-card'));
    document.querySelectorAll('main *, dialog').forEach((element) => {
      const {borderTopWidth, borderTopLeftRadius} = getComputedStyle(element);
      if (Number.parseFloat(borderTopWidth) > 0 && Math.abs(Number.parseFloat(borderTopLeftRadius) - 0.75 * rem) < 0.5 && element.clientWidth > 200) {
        element.setAttribute('data-card', '');
      }
    });
  });
}

/** The borders that are drawn around a field, by the field or by the box of Material around it. */
export function outline(field: Locator): Promise<{widths: number[]; colours: string[]; radius: number; height: number}> {
  return field.evaluate((element) => {
    const box = element.closest('.mat-mdc-text-field-wrapper') ?? element;
    const context = new OffscreenCanvas(1, 1).getContext('2d', {willReadFrequently: true})!;
    const hex = (colour: string) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = colour;
      context.fillRect(0, 0, 1, 1);
      return `#${Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3).map((value) => value.toString(16).padStart(2, '0')).join('')}`;
    };
    const [widths, colours, radii] = [new Set<number>(), new Set<string>(), [0]];
    for (const one of [box, ...box.querySelectorAll('*')]) {
      const style = getComputedStyle(one);
      for (const side of ['top', 'right', 'bottom', 'left']) {
        const width = Number.parseFloat(style.getPropertyValue(`border-${side}-width`));
        if (width > 0 && style.getPropertyValue(`border-${side}-style`) !== 'none' && one.checkVisibility({visibilityProperty: true})) {
          widths.add(width);
          colours.add(hex(style.getPropertyValue(`border-${side}-color`)));
          if (side === 'left') {
            radii.push(Number.parseFloat(style.borderTopLeftRadius));
          }
        }
      }
    }
    return {widths: [...widths], colours: [...colours], radius: Math.max(...radii), height: box.getBoundingClientRect().height};
  });
}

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

export const swipeLine = (around: Locator): Locator => around.getByText(/^\s*Swipe the table for .+\.\s*$/);
