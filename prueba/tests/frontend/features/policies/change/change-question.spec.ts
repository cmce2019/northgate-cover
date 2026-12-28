import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ChangeQuestion } from '../../../../../src/frontend/src/app/features/policies/change/change-question';
import {
  cancellationQuestion,
  endorsementQuestion,
  type QuestionContent,
} from '../../../../../src/frontend/src/app/features/policies/change/change-texts';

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

describe('ChangeQuestion, what it asks', () => {
  // jsdom has no modal dialogs.
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.open = true;
    };
  });

  function ask(content: QuestionContent) {
    const fixture = TestBed.createComponent(ChangeQuestion);
    fixture.componentRef.setInput('content', content);
    fixture.detectChanges();
    const question = fixture.nativeElement as HTMLElement;
    const all = (selector: string) =>
      Array.from(question.querySelectorAll(selector), (element) =>
        element.textContent?.replace(/\s+/g, ' ').trim(),
      );
    return { question, all };
  }

  it('S23_AC6_asks_about_an_endorsement_with_the_money_and_the_old_and_new_values', () => {
    const { question, all } = ask(QUESTION);

    expect(all('h2')).toEqual(['Change policy NC-000123 from 24 Jun 2027?']);
    expect(all('.money p')).toEqual([
      'Additional premium',
      '€376.96',
      'For 182 of 365 days of the term',
    ]);
    expect(all('dt, dd')).toEqual([
      'Insured value',
      'Before€300,000.00',
      'From 24 Jun 2027€600,000.00',
      'Annual premium',
      'Before€630.00',
      'From 24 Jun 2027€1,386.00',
    ]);
    expect(all('button')).toEqual(['Go back', 'Confirm change']);
    expect(question.textContent).not.toContain('This cannot be undone.');
  });

  it('S23_AC6_asks_about_a_cancellation_with_the_money_and_that_it_cannot_be_undone', () => {
    const { question, all } = ask(
      cancellationQuestion('NC-000123', {
        effectiveDate: '2027-06-06',
        daysRemaining: 200,
        daysInTerm: 365,
        lastDayWithCover: '2027-06-05',
        refund: '-345.21',
        reversals: [{ effectiveDate: '2027-06-24', amount: '-376.96' }],
        total: '-722.17',
      }),
    );

    expect(all('h2')).toEqual(['Cancel policy NC-000123 from 6 Jun 2027?']);
    expect(all('.money p')).toEqual(['Total refund', '€722.17', 'Last day with cover: 5 Jun 2027']);
    expect(all('dt, dd')).toEqual([
      'Premium of the 200 days without cover',
      '€345.21',
      'Change from 24 Jun 2027, reversed',
      '€376.96',
    ]);
    expect(question.textContent).toContain('This cannot be undone.');
    expect(all('button')).toEqual(['Keep policy', 'Confirm cancellation']);
  });
});
