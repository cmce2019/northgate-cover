import { Component, signal, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  isBehindNotice,
  UpdatedNotice,
} from '../../../../../src/frontend/src/app/features/policies/change/updated-notice';

/* The window around the notice (S11_AC2). jsdom has no layout, so the places are given here. */

/** A ResizeObserver that the test can call. */
class Sizes {
  static last: Sizes | undefined;
  observed = false;
  constructor(readonly changed: () => void) {
    Sizes.last = this;
  }
  observe(): void {
    this.observed = true;
  }
  disconnect(): void {
    this.observed = false;
  }
}

/** The notice as the page has it. */
@Component({
  imports: [UpdatedNotice],
  template: `<app-updated-notice
    [shown]="shown()"
    [busy]="busy()"
    [over]="over()"
    (reload)="pressed = pressed + 1"
  />`,
})
class Page {
  readonly notice = viewChild.required(UpdatedNotice);
  readonly shown = signal(false);
  readonly busy = signal(false);
  readonly over = signal(false);
  pressed = 0;
}

describe('UpdatedNotice', () => {
  const original = globalThis.ResizeObserver;
  const scrolled: Element[] = [];
  let height = 80;

  beforeEach(() => {
    height = 80;
    scrolled.length = 0;
    Sizes.last = undefined;
    globalThis.ResizeObserver = Sizes as unknown as typeof ResizeObserver;
    // The notice starts at 500, and an element ends where its `data-bottom` says.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const notice = this.matches('app-updated-notice');
      const bottom = notice ? 500 + height : Number(this.dataset['bottom'] ?? 100);
      const top = notice ? 500 : bottom - 40;
      return { top, bottom, height: bottom - top } as DOMRect;
    });
    HTMLElement.prototype.scrollIntoView = function () {
      scrolled.push(this);
    };
  });

  afterEach(() => {
    globalThis.ResizeObserver = original;
    vi.restoreAllMocks();
    delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
    document.documentElement.removeAttribute('style');
    document.body.replaceChildren();
  });

  async function render() {
    const fixture = TestBed.createComponent(Page);
    const root = fixture.nativeElement as HTMLElement;
    const element = (tag: string, bottom: number, parent: Element = document.body) => {
      const made = document.createElement(tag);
      made.tabIndex = 0;
      made.dataset['bottom'] = String(bottom);
      parent.append(made);
      return made;
    };
    document.body.append(root);
    const set = async (name: 'shown' | 'over', value: boolean) => {
      fixture.componentInstance[name].set(value);
      await fixture.whenStable();
    };
    await fixture.whenStable();
    const host = root.querySelector('app-updated-notice') as HTMLElement;
    const status = () => host.querySelector('[role=status]') as HTMLElement;
    const button = () => host.querySelector('button');
    const padding = () => document.documentElement.style.getPropertyValue('scroll-padding-bottom');
    return { fixture, host, element, set, status, button, padding };
  }

  it('S11_AC2_puts_its_text_into_a_status_that_is_always_there_and_takes_no_focus', async () => {
    const { set, status, button, element } = await render();
    const empty = status();
    expect(empty.textContent).toBe('');
    expect(button()).toBeNull();
    const field = element('input', 100);
    field.focus();

    await set('shown', true);

    expect(status()).toBe(empty);
    expect(empty.textContent?.trim()).toBe('This policy was updated. Reload to see the changes.');
    expect(button()?.textContent?.trim()).toBe('Reload policy');
    expect(document.activeElement).toBe(field);
    expect(scrolled).toEqual([]);
  });

  it('S11_AC2_keeps_its_height_free_below_while_it_is_there_and_measures_again', async () => {
    const { set, padding } = await render();
    expect(padding()).toBe('');

    await set('shown', true);
    expect(padding()).toBe('max(4rem, 80px + 0.5rem)');
    expect((Sizes.last as Sizes).observed).toBe(true);
    height = 120;
    (Sizes.last as Sizes).changed();
    expect(padding()).toBe('max(4rem, 120px + 0.5rem)');
    await set('shown', false);

    expect(padding()).toBe('');
    expect((Sizes.last as Sizes).observed).toBe(false);
  });

  it('S11_AC2_scrolls_to_an_element_that_gets_the_focus_behind_it', async () => {
    const { set, element } = await render();
    await set('shown', true);
    const above = element('input', 500);
    const behind = element('input', 501);

    above.focus();
    expect(scrolled).toEqual([]);
    behind.focus();

    expect(scrolled).toEqual([behind]);
  });

  it('S11_AC2_has_nothing_behind_it_while_it_is_not_shown', async () => {
    const { set, element } = await render();
    const low = element('input', 900);
    expect(isBehindNotice(low)).toBe(false);

    await set('shown', true);

    expect(isBehindNotice(low)).toBe(true);
  });

  it('S11_AC2_leaves_alone_what_is_in_the_notice_or_in_the_question', async () => {
    const { set, element, host, button } = await render();
    await set('shown', true);
    const behind = element('input', 900);
    const dialog = element('dialog', 900) as HTMLDialogElement;
    // jsdom gives nothing in a closed dialog the focus.
    dialog.open = true;
    const inQuestion = element('button', 900, dialog);

    behind.focus();
    expect(scrolled).toEqual([behind]);
    scrolled.length = 0;
    inQuestion.focus();
    expect(document.activeElement).toBe(inQuestion);
    (button() as HTMLButtonElement).dataset['bottom'] = '900';
    (button() as HTMLButtonElement).focus();

    expect(scrolled).toEqual([]);
    expect(host.contains(document.activeElement)).toBe(true);
  });

  it.each(['gone', 'left'])('S11_AC2_takes_its_listener_and_padding_away_when_%s', async (how) => {
    const { set, element, fixture, padding } = await render();
    await set('shown', true);
    const behind = element('input', 900);
    behind.focus();
    expect(scrolled).toEqual([behind]);
    scrolled.length = 0;
    behind.blur();

    if (how === 'gone') {
      await set('shown', false);
    } else {
      fixture.destroy();
    }
    behind.focus();

    expect(scrolled).toEqual([]);
    expect(padding()).toBe('');
  });

  it('S11_AC2_says_when_Reload_policy_is_pressed', async () => {
    const { set, button, fixture } = await render();
    await set('shown', true);

    (button() as HTMLButtonElement).click();

    expect(fixture.componentInstance.pressed).toBe(1);
  });

  it('S11_AC2_gives_the_focus_back_to_the_element_that_had_it_before_its_button', async () => {
    const { set, element, button } = await render();
    await set('shown', true);
    const field = element('input', 100);
    field.focus();
    (button() as HTMLButtonElement).focus();

    await set('shown', false);

    expect(document.activeElement).toBe(field);
  });

  it('S11_AC2_leaves_the_focus_alone_when_its_button_does_not_have_it', async () => {
    const { set, element, button } = await render();
    await set('shown', true);
    const [before, after] = [element('input', 100), element('input', 100)];
    before.focus();
    (button() as HTMLButtonElement).focus();
    after.focus();

    await set('shown', false);

    expect(document.activeElement).toBe(after);
  });

  it('S11_AC2_gives_no_focus_when_the_policy_is_over', async () => {
    const { set, element, button } = await render();
    await set('shown', true);
    element('input', 100).focus();
    (button() as HTMLButtonElement).focus();

    await set('over', true);
    await set('shown', false);

    expect(document.activeElement).toBe(document.body);
  });

  it('S11_AC2_gives_no_focus_to_an_element_that_has_left_the_page', async () => {
    const { set, element, button } = await render();
    await set('shown', true);
    const field = element('input', 100);
    field.focus();
    (button() as HTMLButtonElement).focus();
    const focus = vi.spyOn(field, 'focus');
    field.remove();

    await set('shown', false);

    expect(focus).not.toHaveBeenCalled();
  });
});
