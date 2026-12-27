import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ChangeQuestion } from '../../../../../src/frontend/src/app/features/policies/change/change-question';
import { endorsementQuestion } from '../../../../../src/frontend/src/app/features/policies/change/change-texts';

const QUESTION = endorsementQuestion('NC-000123', {
  effectiveDate: '2027-06-24',
  daysRemaining: 182,
  daysInTerm: 365,
  before: { insuredValue: '300000.00', annualPremium: '630.00' },
  after: { insuredValue: '600000.00', annualPremium: '1386.00' },
  amount: '376.96',
});

// The styles stop the page behind a question from scrolling, which takes its scrollbar away for a moment.
describe('ChangeQuestion, the page behind it', () => {
  let fixture: ComponentFixture<ChangeQuestion>;
  let question: HTMLElement;
  /** What happened to the page, in its order. */
  let events: string[];

  const room = () => document.documentElement.style.getPropertyValue('--app-scrollbar-room');

  // jsdom has no modal dialogs.
  beforeEach(() => {
    events = [];
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      events.push(`opened with a room of ${room()}`);
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      events.push('closed');
      this.open = false;
      this.dispatchEvent(new Event('close'));
    };
    vi.stubGlobal('innerWidth', 375);
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(360);
    vi.stubGlobal('scrollY', 1922);
    vi.stubGlobal('scrollTo', ({ top }: ScrollToOptions) => events.push(`scrolled to ${top}`));
    fixture = TestBed.createComponent(ChangeQuestion);
    fixture.componentInstance.dismissed.subscribe(() => events.push('dismissed'));
    question = fixture.nativeElement as HTMLElement;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.documentElement.style.removeProperty('--app-scrollbar-room');
  });

  function show(content: typeof QUESTION | undefined): void {
    fixture.componentRef.setInput('content', content);
    fixture.detectChanges();
  }

  it('S23_AC6_measures_the_scrollbar_before_the_question_opens', () => {
    show(QUESTION);

    expect(events).toEqual(['opened with a room of 15px']);
  });

  // Escape and the first button close the dialog, and then the page gives the focus back.
  it('S23_AC6_sets_the_place_again_before_the_page_gets_the_focus_back', () => {
    show(QUESTION);
    events.length = 0;

    question.querySelector<HTMLButtonElement>('button')?.click();

    expect(events).toEqual(['closed', 'scrolled to 1922', 'dismissed']);
  });

  it('S23_AC6_sets_the_place_again_when_the_page_closes_the_question', () => {
    show(QUESTION);
    events.length = 0;

    show(undefined);

    expect(events).toEqual(['closed', 'scrolled to 1922']);
  });

  it('S23_AC6_takes_the_place_anew_each_time_the_question_opens', () => {
    show(QUESTION);
    show(undefined);
    vi.stubGlobal('scrollY', 40);
    show(QUESTION);
    // The place behind an open question is the one from before it opened.
    vi.stubGlobal('scrollY', 0);
    show({ ...QUESTION });
    events.length = 0;

    show(undefined);

    expect(events).toEqual(['closed', 'scrolled to 40']);
  });
});
