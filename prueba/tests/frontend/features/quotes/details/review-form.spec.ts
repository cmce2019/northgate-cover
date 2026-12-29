import { TestBed } from '@angular/core/testing';
import type { ApiError } from '../../../../../src/frontend/src/app/core/errors/api-error';
import { ReviewForm } from '../../../../../src/frontend/src/app/features/quotes/details/review-form';
import { aboveTheWindow, restoreTheWindow } from '../../../testing/in-sight';

const HINT = 'Do not write personal or health data.';

describe('ReviewForm', () => {
  afterEach(() => {
    restoreTheWindow();
    document.body.replaceChildren();
  });

  it('S16_AC6_describes_the_comment_with_the_hint_also_before_an_error', () => {
    const fixture = TestBed.createComponent(ReviewForm);
    const page = fixture.nativeElement as HTMLElement;
    const describedBy = () =>
      page.querySelector('textarea')?.getAttribute('aria-describedby')?.split(' ');
    fixture.detectChanges();

    expect(describedBy()).toEqual(['comment-hint']);
    expect(page.querySelector('#comment-hint')?.textContent?.trim()).toBe(HINT);

    fixture.componentRef.setInput('error', {
      kind: 'api-error',
      status: 400,
      code: 'VALIDATION_FAILED',
      correlationId: '',
      params: {},
      errors: [{ field: 'comment', code: 'REQUIRED', message: 'comment is required' }],
    } satisfies ApiError);
    fixture.detectChanges();

    expect(describedBy()).toEqual(['comment-hint', 'comment-error']);
    expect(page.querySelector('#comment-hint')?.textContent?.trim()).toBe(HINT);
  });

  it('S29_AC3_focuses_a_rejected_comment_and_scrolls_to_its_label_hint_and_error', async () => {
    const fixture = TestBed.createComponent(ReviewForm);
    const page = fixture.nativeElement as HTMLElement;
    document.body.append(page);
    fixture.detectChanges();
    const scrolled = aboveTheWindow();
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');

    fixture.componentRef.setInput('error', {
      kind: 'api-error',
      status: 400,
      code: 'VALIDATION_FAILED',
      correlationId: '',
      params: {},
      errors: [{ field: 'comment', code: 'REQUIRED', message: 'comment is required' }],
    } satisfies ApiError);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
    expect(document.activeElement).toBe(page.querySelector('textarea'));
    expect(scrolled).toEqual([page.querySelector('.field')]);
  });
});
