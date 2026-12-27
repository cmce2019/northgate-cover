import type {Page} from '@playwright/test';

export type Area = {x: number; y: number; width: number; height: number};
type Pixels = {width: number; height: number; data: number[]};

/**
 * What the page draws in this area, as red, green, blue and alpha. An empty page of its own reads the picture and gives the numbers
 * back as one text: Playwright handles a list one number at a time, which took seconds for the millions of numbers of a large area.
 */
export async function pixels(page: Page, clip: Area): Promise<Pixels> {
  const picture = await page.screenshot({clip, scale: 'css', caret: 'hide'});
  const reader = await page.context().newPage();
  try {
    const {width, height, bytes} = await reader.evaluate(async (source) => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(source), (letter) => letter.charCodeAt(0))]));
      const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
      context.drawImage(image, 0, 0);
      const packed = new FileReader();
      packed.readAsDataURL(new Blob([context.getImageData(0, 0, image.width, image.height).data]));
      await new Promise((resolve, reject) => {
        packed.onload = resolve;
        packed.onerror = reject;
      });
      return {width: image.width, height: image.height, bytes: (packed.result as string).split(',')[1]};
    }, picture.toString('base64'));
    return {width, height, data: Array.from(Buffer.from(bytes, 'base64'))};
  } finally {
    await reader.close();
  }
}

/** The size of what is drawn on a white area. A very light pixel does not count. */
export function drawn({width, height, data}: Pixels): {width: number; height: number} {
  const columns = new Set<number>();
  const rows = new Set<number>();
  for (let index = 0; index < width * height; index++) {
    if (Math.min(...data.slice(index * 4, index * 4 + 3)) < 200) {
      columns.add(index % width);
      rows.add(Math.floor(index / width));
    }
  }
  const length = (places: Set<number>) => (places.size ? Math.max(...places) - Math.min(...places) + 1 : 0);
  return {width: length(columns), height: length(rows)};
}

/** How many pixels an eye can tell apart: at least 20 of 255 in one of the three colours. */
export function different(one: Pixels, other: Pixels): number {
  if (one.width !== other.width || one.height !== other.height) {
    return Infinity;
  }
  let count = 0;
  for (let index = 0; index < one.data.length; index += 4) {
    if ([0, 1, 2].some((colour) => Math.abs(one.data[index + colour] - other.data[index + colour]) >= 20)) {
      count++;
    }
  }
  return count;
}

/** The colours that the page draws in this area, as `#rrggbb`, line by line. */
export async function drawnColours(page: Page, clip: Area): Promise<string[]> {
  const {width, height, data} = await pixels(page, clip);
  return Array.from({length: width * height}, (_, index) =>
    `#${data.slice(index * 4, index * 4 + 3).map((value) => value.toString(16).padStart(2, '0')).join('')}`);
}
