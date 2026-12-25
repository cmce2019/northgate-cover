import { TestBed } from '@angular/core/testing';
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

describe('ChangeQuestion', () => {
  const root = document.documentElement;

  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(root, 'clientWidth');
    root.removeAttribute('style');
  });

  // A modal question takes the scrollbar of the page away, so the styles give its room back to the page.
  it('S23_AC6_keeps_the_width_that_the_scrollbar_of_the_page_had_before_it_opened', () => {
    let clientWidth = 1265;
    vi.stubGlobal('innerWidth', 1280);
    Object.defineProperty(root, 'clientWidth', { configurable: true, get: () => clientWidth });
    // jsdom has no modal dialogs. As in a browser, the page is wider once one is open.
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.open = true;
      clientWidth = 1280;
    };
    const fixture = TestBed.createComponent(ChangeQuestion);

    fixture.componentRef.setInput('content', QUESTION);
    fixture.detectChanges();

    expect(root.style.getPropertyValue('--app-scrollbar-room')).toBe('15px');
  });
});
