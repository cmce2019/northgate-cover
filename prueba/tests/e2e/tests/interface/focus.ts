import {expect, type Locator, type Page} from '@playwright/test';

const FOCUSABLE = 'a, button, input, select, textarea, [tabindex]';

/** What the page draws around each thing that can have the focus, while it does not have it. The focus stays where it is. */
export async function rememberUnfocused(page: Page): Promise<void> {
  await page.evaluate((focusable) => {
    // A style that is still changing would be remembered as neither one nor the other.
    const still = new CSSStyleSheet();
    still.replaceSync('*, *::before, *::after { transition: none !important; animation: none !important; }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, still];
    type Look = {element: Element; outline: string; inside: boolean; borders: string[]};
    const look = (element: Element): Look[] => {
      // The border of a field of Material is in the box around it.
      const box = element.closest('.mat-mdc-text-field-wrapper');
      return [element, ...(box ? [box, ...box.querySelectorAll('*')] : [])].flatMap((one) => ['', '::before', '::after'].map((part) => {
        const style = getComputedStyle(one, part || null);
        const drawn = !part || (style.content !== 'none' && style.content !== 'normal' && style.display !== 'none');
        const sides = ['top', 'right', 'bottom', 'left'].map((side) => {
          const [width, kind, colour] = ['width', 'style', 'color'].map((name) => style.getPropertyValue(`border-${side}-${name}`));
          return drawn && Number.parseFloat(width) > 0 && kind !== 'none' ? `${width} ${kind} ${colour}` : '';
        });
        const outlined = drawn && style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0;
        return {
          element: one,
          outline: outlined ? `${style.outlineWidth} ${style.outlineStyle} ${style.outlineColor}` : '',
          inside: Number.parseFloat(style.outlineOffset) < 0,
          borders: sides,
        };
      }));
    };
    const focused = document.activeElement as HTMLElement;
    focused.blur();
    const before = new Map(Array.from(document.querySelectorAll(focusable), (element) => [element, look(element)]));
    if (focused !== document.body) {
      focused.focus({focusVisible: true} as FocusOptions);
    }

    const context = document.createElement('canvas').getContext('2d', {willReadFrequently: true})!;
    context.canvas.width = context.canvas.height = 1;
    /** Red, green, blue and alpha of any colour of CSS. */
    const channels = (colour: string) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = colour;
      context.fillRect(0, 0, 1, 1);
      return Array.from(context.getImageData(0, 0, 1, 1).data);
    };
    const light = (colour: string) => {
      const [red, green, blue] = channels(colour).slice(0, 3).map((value) => value / 255)
        .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    };
    const behind = (element: Element | null): string => {
      if (!element) {
        return 'white';
      }
      const {backgroundColor} = getComputedStyle(element);
      return channels(backgroundColor)[3] > 250 ? backgroundColor : behind(element.parentElement);
    };
    /** WCAG 2.1 asks 3 to 1 for the mark of the focus. A shadow or a new background is not a mark. */
    const stands = (colour: string, around: Element | null) => {
      const [bright, dark] = [light(colour), light(behind(around))].sort((one, other) => other - one);
      return channels(colour)[3] > 200 && (bright + 0.05) / (dark + 0.05) >= 3;
    };
    const colourOf = (line: string) => line.replace(/^\S+ \S+ /, '');

    Object.assign(window, {focusSeen: (): string => {
      const element = document.activeElement;
      if (!element || element === document.body) {
        return 'nothing has the focus';
      }
      const name = `${element.tagName} "${(element.textContent!.trim() || element.id).slice(0, 40)}"`;
      const {left, top, width, height} = element.getBoundingClientRect();
      const [x, y] = [Math.max(0, left) + Math.min(width, innerWidth) / 2, top + height / 2];
      const drawn = document.elementFromPoint(x, y);
      const box = element.closest('.mat-mdc-text-field-wrapper') ?? element;
      if (height < innerHeight && !(drawn && (box.contains(drawn) || drawn.contains(element)))) {
        return `${name} is not in sight`;
      }
      const old = before.get(element);
      const marked = look(element).some((now, index) => {
        const then = old?.[index] ?? {outline: '', borders: []};
        // An outline with a negative offset is drawn over the element, and not around it.
        const around = now.inside ? now.element : element.parentElement;
        return (now.outline !== then.outline && now.outline !== '' && (/ auto /.test(now.outline) || stands(colourOf(now.outline), around)))
          || now.borders.some((border, side) => border !== '' && border !== then.borders[side]
            && stands(colourOf(border), element.parentElement));
      });
      return marked ? 'seen' : `${name} looks as without the focus`;
    }});
  }, FOCUSABLE);
}

/** What has the focus is in sight and has a mark that it does not have without it. */
export async function expectFocusSeen(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => (window as unknown as {focusSeen: () => string}).focusSeen()), {intervals: [50]}).toBe('seen');
}

/** Presses Tab until the element has the focus, and checks every stop on the way. */
export async function tabTo(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeVisible();
  await rememberUnfocused(page);
  for (let presses = 0; presses < 40; presses++) {
    await page.keyboard.press('Tab');
    await expectFocusSeen(page);
    if (await target.evaluate((element) => element === document.activeElement)) {
      return;
    }
  }
  throw new Error(`Tab does not reach ${target}`);
}

/**
 * The keys that write this date in a date field. Their order depends on the language of the computer, not on the one of the
 * page, so an empty page of its own tries them.
 */
export async function keysOfDate(page: Page, date: string): Promise<string> {
  const [year, month, day] = date.split('-');
  const trial = await page.context().newPage();
  for (const keys of [`${month}${day}${year}`, `${day}${month}${year}`, `${year}${month}${day}`]) {
    await trial.setContent('<input type="date">');
    await trial.locator('input').focus();
    await trial.keyboard.type(keys);
    if (await trial.locator('input').inputValue() === date) {
      await trial.close();
      return keys;
    }
  }
  throw new Error('No order of day, month and year writes the date');
}
