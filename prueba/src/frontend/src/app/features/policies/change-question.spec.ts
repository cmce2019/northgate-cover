import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ChangeQuestion } from './change-question';
import { endorsementQuestion } from './change-texts';

const QUESTION = endorsementQuestion('NC-000123', {
  effectiveDate: '2027-06-24',
  daysRemaining: 182,
  daysInTerm: 365,
  before: { insuredValue: '300000.00', annualPremium: '630.00' },
  after: { insuredValue: '600000.00', annualPremium: '1386.00' },
  amount: '376.96',
});

// The page behind a question keeps its scrollbar, so the question stops what would scroll the page.
describe('ChangeQuestion, the page behind it', () => {
  let fixture: ComponentFixture<ChangeQuestion>;
  let question: HTMLElement;
  let dialog: HTMLDialogElement;
  let part: HTMLElement;
  let confirm: HTMLElement;

  // jsdom has no modal dialogs.
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.open = false;
    };
    fixture = TestBed.createComponent(ChangeQuestion);
    fixture.componentRef.setInput('content', QUESTION);
    fixture.detectChanges();
    question = fixture.nativeElement as HTMLElement;
    document.body.append(question);
    dialog = question.querySelector('dialog') as HTMLDialogElement;
    part = question.querySelector('.part') as HTMLElement;
    confirm = question.querySelectorAll('button')[1];
    // The box of the question. The dialog also gets the events of what is around it.
    dialog.getBoundingClientRect = () => ({ left: 0, right: 540, top: 0, bottom: 600 }) as DOMRect;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    question.remove();
  });

  /** A part of 100px in a window too low for its content of 300px. */
  function scrolledTo(scrollTop: number): void {
    Object.defineProperties(part, {
      clientHeight: { configurable: true, value: 100 },
      scrollHeight: { configurable: true, value: 300 },
    });
    part.scrollTop = scrollTop;
  }

  /** Whether the question kept the browser from doing what the event does. */
  function stopped(target: EventTarget, event: Event): boolean {
    target.dispatchEvent(event);
    return event.defaultPrevented;
  }

  function wheel(deltaY: number, more: WheelEventInit = {}): WheelEvent {
    return new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY, ...more });
  }

  function key(name: string, more: KeyboardEventInit = {}): KeyboardEvent {
    return new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: name, ...more });
  }

  function touch(type: string, ...heights: number[]): Event {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'touches', {
      value: heights.map((clientY) => ({ clientX: 0, clientY })),
    });
    return event;
  }

  // A browser that scrolled the question itself could go on with the page: it does not ask again for the next events
  // of the same turn of the wheel. So every turn is stopped, and the question scrolls by its own hand.
  it('S23_AC6_never_lets_the_browser_scroll_with_the_wheel', () => {
    expect(stopped(part, wheel(100))).toBe(true);
    expect(stopped(dialog, wheel(-100))).toBe(true);
    expect(stopped(confirm, wheel(0, { deltaX: 100 }))).toBe(true);
    scrolledTo(0);
    expect(stopped(part, wheel(100))).toBe(true);
  });

  it('S23_AC6_scrolls_the_part_above_the_buttons_with_the_wheel', () => {
    scrolledTo(0);
    stopped(part, wheel(60));
    stopped(part, wheel(60));
    expect(part.scrollTop).toBe(120);
    stopped(part, wheel(-20));
    expect(part.scrollTop).toBe(100);
    stopped(confirm, wheel(50));
    expect(part.scrollTop).toBe(100);
  });

  it('S23_AC6_scrolls_nothing_with_the_wheel_over_what_covers_the_page', () => {
    Object.defineProperties(dialog, {
      clientHeight: { value: 100 },
      scrollHeight: { value: 300 },
    });

    stopped(dialog, wheel(100, { clientX: 700 }));
    expect(dialog.scrollTop).toBe(0);
    stopped(dialog, wheel(100));
    expect(dialog.scrollTop).toBe(100);
  });

  it('S23_AC6_leaves_the_zoom_of_the_browser_alone', () => {
    expect(stopped(part, wheel(100, { ctrlKey: true }))).toBe(false);
    expect(stopped(part, wheel(100, { metaKey: true }))).toBe(false);
    expect(stopped(part, touch('touchstart', 300, 400))).toBe(false);
    expect(stopped(part, touch('touchmove', 200, 500))).toBe(false);
    vi.stubGlobal('visualViewport', { scale: 2 });
    stopped(part, touch('touchstart', 300));
    expect(stopped(part, touch('touchmove', 200))).toBe(false);
  });

  it('S23_AC6_lets_a_finger_scroll_the_part_above_the_buttons_up_to_its_ends', () => {
    stopped(part, touch('touchstart', 300));
    expect(stopped(part, touch('touchmove', 200))).toBe(true);

    scrolledTo(0);
    stopped(part, touch('touchstart', 300));
    expect(stopped(part, touch('touchmove', 200))).toBe(false);
    expect(stopped(part, touch('touchmove', 250))).toBe(true);
  });

  it('S23_AC6_stops_the_keys_that_would_scroll_the_page', () => {
    for (const name of ['Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft']) {
      expect(stopped(document.body, key(name)), name).toBe(true);
      expect(stopped(confirm, key(name)), name).toBe(true);
    }
    expect(stopped(part, key(' '))).toBe(true);
  });

  // As with the wheel: a browser that scrolls the question for one key can go on with the page for the next.
  it('S23_AC6_scrolls_the_part_above_the_buttons_with_the_keys', () => {
    scrolledTo(0);
    const after = (name: string, more: KeyboardEventInit = {}) => {
      expect(stopped(part, key(name, more)), name).toBe(true);
      return part.scrollTop;
    };

    expect(after('ArrowDown')).toBe(40);
    expect(after('ArrowUp')).toBe(0);
    expect(after('PageDown')).toBe(87.5);
    expect(after(' ')).toBe(175);
    expect(after(' ', { shiftKey: true })).toBe(87.5);
    expect(after('PageUp')).toBe(0);
    expect(after('End')).toBeGreaterThanOrEqual(200);
    part.scrollTop = 200;
    expect(after('Home')).toBeLessThanOrEqual(0);
  });

  it('S23_AC6_leaves_the_other_keys_and_the_shortcuts_of_the_browser_alone', () => {
    for (const name of ['Tab', 'Escape', 'Enter', 'a', '+', '-']) {
      expect(stopped(confirm, key(name)), name).toBe(false);
    }
    // Space presses the button.
    expect(stopped(confirm, key(' '))).toBe(false);
    // Back and forward, and the next tab.
    expect(stopped(confirm, key('ArrowLeft', { altKey: true }))).toBe(false);
    expect(stopped(confirm, key('ArrowRight', { metaKey: true }))).toBe(false);
    expect(stopped(confirm, key('PageDown', { ctrlKey: true }))).toBe(false);
  });

  it('S23_AC6_lets_the_page_scroll_again_once_it_is_closed', () => {
    fixture.componentRef.setInput('content', undefined);
    fixture.detectChanges();

    expect(stopped(document.body, key('PageDown'))).toBe(false);
    expect(stopped(document.body, wheel(100))).toBe(false);
  });

  // A browser asks a listener on the dialog only over the box of the dialog, not always over what covers the page.
  it('S23_AC6_stops_the_wheel_wherever_it_turns_on_the_page', () => {
    expect(stopped(document.body, wheel(100, { clientX: 700 }))).toBe(true);
  });
  // A browser does not ask about the first turns of the wheel after a listener is added, and these moved the page.
  it('S23_AC6_listens_before_the_question_opens_so_that_the_browser_asks_from_the_first_turn', () => {
    const add = vi.spyOn(document, 'addEventListener');

    TestBed.createComponent(ChangeQuestion).detectChanges();

    for (const type of ['wheel', 'touchmove']) {
      expect(add).toHaveBeenCalledWith(
        type,
        expect.any(Function),
        expect.objectContaining({ passive: false }),
      );
    }
    add.mockRestore();
  });
});
