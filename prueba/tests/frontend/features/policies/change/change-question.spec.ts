import { TestBed } from '@angular/core/testing';
import { ChangeQuestion } from '../../../../../src/frontend/src/app/features/policies/change/change-question';
import {
  cancellationQuestion,
  type QuestionContent,
} from '../../../../../src/frontend/src/app/features/policies/change/change-texts';
import { buttons, text } from '../../../testing/page';

describe('ChangeQuestion', () => {
  function ask(content: QuestionContent) {
    const fixture = TestBed.createComponent(ChangeQuestion);
    fixture.componentRef.setInput('content', content);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('S23_AC6_asks_about_a_cancellation_with_the_money_and_that_it_cannot_be_undone', () => {
    const question = ask(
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

    for (const words of [
      'Cancel policy NC-000123 from 6 Jun 2027?',
      'Total refund €722.17 Last day with cover: 5 Jun 2027',
      'Premium of the 200 days without cover €345.21',
      'Change from 24 Jun 2027, reversed €376.96',
      'This cannot be undone.',
    ]) {
      expect(text(question)).toContain(words);
    }
    expect(buttons(question)).toEqual(['Keep policy', 'Confirm cancellation']);
  });
});
