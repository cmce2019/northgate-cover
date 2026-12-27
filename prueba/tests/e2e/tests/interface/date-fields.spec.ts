import {expect, type Locator, type Page} from '@playwright/test';
import {test} from '../login/login';
import {CancelForm} from '../policies/cancellations';
import {POLICY} from '../policies/policies';
import {withETag} from '../policies/endorsements';
import {QuoteForm} from '../quotes/quotes';
import {COMPUTER, doubleText, NEW_QUOTE, openView, settled, SIZES} from './pages';
import {different, drawn, picture, pixels, type Area} from './pixels';

/** The three forms with a date. */
const DATE_FIELDS: {name: string; open: (page: Page) => Promise<Locator>}[] = [
  {name: 'new quote', open: async (page) => {
    await openView(page, NEW_QUOTE);
    return new QuoteForm(page).startDate;
  }},
  {name: 'endorse policy', open: async (page) => (await openPolicy(page)).endorsement.date},
  {name: 'cancel policy', open: async (page) => (await openPolicy(page)).date},
];

async function openPolicy(page: Page): Promise<CancelForm> {
  const form = new CancelForm(page);
  await form.openMocked(() => withETag(POLICY, '"0"'));
  await settled(page);
  return form;
}

/** Leaves only this field in sight, with black text on white. Nothing changes its place, and what cuts the text still does. */
async function showOnly(field: Locator): Promise<void> {
  await field.evaluate((element) => {
    element.setAttribute('data-only', '');
    const only = new CSSStyleSheet();
    only.replaceSync(`
      html, body { background: white !important; }
      *, *::before, *::after { visibility: hidden !important; transition: none !important; }
      [data-only][data-only][data-only] { visibility: visible !important; color: black !important; background: none !important;
        border-color: transparent !important; outline: none !important; box-shadow: none !important; }`);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, only];
  });
}

/** Adds a rule for the field that `showOnly` left. */
async function change(field: Locator, rule: string): Promise<void> {
  await field.evaluate((_, text) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(text);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }, rule);
}

const HIDDEN_BUTTON = 'input[data-only][data-only]::-webkit-calendar-picker-indicator { visibility: hidden !important; }';

async function around(field: Locator, margin: number): Promise<Area> {
  await field.scrollIntoViewIfNeeded();
  const {x, y, width, height} = (await field.boundingBox())!;
  const left = Math.max(0, Math.floor(x) - margin);
  const top = Math.max(0, Math.floor(y) - margin);
  const {width: right, height: bottom} = field.page().viewportSize()!;
  return {
    x: left, y: top, width: Math.min(right, Math.ceil(x + width) + margin) - left, height: Math.min(bottom, Math.ceil(y + height) + margin) - top,
  };
}

for (const size of SIZES) {
  for (const text of [100, 200]) {
    for (const {name, open} of DATE_FIELDS) {
      test(`S18_AC4 ${name}, ${size.width} px, text at ${text}%: the text of an empty date field is whole`, async ({page}) => {
        await page.setViewportSize(size);
        if (text === 200) {
          await doubleText(page);
        }
        const field = await open(page);
        await expect(field).toHaveValue('');
        await showOnly(field);
        await change(field, HIDDEN_BUTTON);
        const now = drawn(await pixels(page, await around(field, 12)));

        // The browser draws this text, so nothing can measure it. The same field with room on every side draws it whole.
        await change(field, `input[data-only][data-only][data-only] { position: fixed !important; inset: 0 auto auto 0 !important;
          box-sizing: border-box !important; width: 100vw !important; height: 8rem !important; max-width: none !important;
          max-height: none !important; margin: 0 !important; padding: 2rem 0 !important; line-height: 4rem !important; }`);
        const whole = drawn(await pixels(page, await around(field, 0)));
        expect(whole.height, 'the text is drawn').toBeGreaterThan(8);
        expect(now.height, 'height of what is drawn of the text').toBe(whole.height);
        // The place between two pixels can make a letter one pixel narrower. A wider text is not a cut one.
        expect(whole.width - now.width, `width ${now.width} of ${whole.width}`).toBeLessThanOrEqual(1);
      });
    }
  }
}

type Node = {backendNodeId: number; attributes?: string[]; children?: Node[]; shadowRoots?: Node[]};

/** The place of the calendar button, which the browser puts inside the field and only its own protocol can find. */
async function calendarButton(page: Page, field: Locator): Promise<Area | undefined> {
  await field.evaluate((element) => element.setAttribute('data-calendar', ''));
  const browser = await page.context().newCDPSession(page);
  try {
    const {root} = await browser.send('DOM.getDocument', {depth: -1, pierce: true});
    const all = (node: Node): Node[] => [node, ...[...(node.shadowRoots ?? []), ...(node.children ?? [])].flatMap(all)];
    const has = (name: string) => ({attributes}: Node) => attributes?.includes(name) ?? false;
    const button = all(all(root as Node).find(has('data-calendar'))!).find(has('-webkit-calendar-picker-indicator'));
    expect(button, 'the browser has a calendar button in the field').toBeDefined();
    // Without a box, for example with `display: none`, the protocol answers with an error.
    const box = await browser.send('DOM.getBoxModel', {backendNodeId: button!.backendNodeId}).catch(() => undefined);
    if (!box) {
      return undefined;
    }
    const [x, y, right, , , bottom] = box.model.border;
    return {x, y, width: right - x, height: bottom - y};
  } finally {
    await browser.detach();
  }
}

for (const {name, open} of DATE_FIELDS) {
  test(`S18_AC4 ${name}: a click with the mouse on the calendar button of the date opens the calendar`, async ({page}) => {
    await page.setViewportSize(COMPUTER);
    const field = await open(page);
    await field.scrollIntoViewIfNeeded();
    const button = await calendarButton(page, field);
    expect(button, 'the field shows its calendar button').toBeDefined();
    expect(Math.min(button!.width, button!.height), 'size of the calendar button').toBeGreaterThanOrEqual(12);

    // The calendar is a window of the browser and not part of the page. `:open` is what the page can know of it.
    const calendarOpen = () => field.evaluate((element) => element.matches(':open'));
    expect(await calendarOpen()).toBe(false);
    await page.mouse.click(button!.x + button!.width / 2, button!.y + button!.height / 2);
    await expect.poll(calendarOpen, {message: 'the calendar is open'}).toBe(true);
    await page.keyboard.press('Escape');
    await expect.poll(calendarOpen, {message: 'Escape closes the calendar'}).toBe(false);

    // A button that is there but cannot be seen would not help the agent.
    const area = await around(field, 0);
    await showOnly(field);
    const before = await picture(page, area);
    await change(field, HIDDEN_BUTTON);
    expect(await different(page, before, await picture(page, area)), 'pixels drawn for the button').toBeGreaterThan(20);
  });
}

/** Red, green, blue and alpha, from 0 to 255, of the colours that the browser uses for the field. */
function colours(field: Locator): Promise<{text: number[]; background: number[]}> {
  return field.evaluate((element) => {
    const rgba = (colour: string) => {
      const context = new OffscreenCanvas(1, 1).getContext('2d')!;
      context.fillStyle = colour;
      context.fillRect(0, 0, 1, 1);
      return Array.from(context.getImageData(0, 0, 1, 1).data);
    };
    const {color, backgroundColor} = getComputedStyle(element);
    return {text: rgba(color), background: rgba(backgroundColor)};
  });
}

const luminance = ([red, green, blue]: number[]) => 0.2126 * red + 0.7152 * green + 0.0722 * blue;

/*
 * WebKit, the browser of an iPhone, writes the date of today in an empty field. It makes that text grey only if the field itself has a
 * background lighter than its text. For WebKit a transparent one is black, and then the date is as dark as one that the agent wrote.
 * Chromium writes `mm/dd/yyyy` and does not show the fault, so this checks its cause. WebKit does not run here: on Linux it needs
 * libraries that only the administrator can install.
 */
for (const {name, open} of DATE_FIELDS) {
  test(`S18_AC4 ${name}: an empty date field has a light background of its own, so that WebKit does not show today as a filled date`, async ({page}) => {
    const field = await open(page);
    await expect(field).toHaveValue('');
    const {text, background} = await colours(field);
    expect(background[3], 'the background of the field is not transparent').toBe(255);
    expect(luminance(background), 'the background is lighter than the text').toBeGreaterThan(luminance(text));
  });
}
