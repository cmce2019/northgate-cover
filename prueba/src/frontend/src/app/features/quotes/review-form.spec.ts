import { TestBed } from '@angular/core/testing';
import type { ApiError } from '../../core/errors/api-error';
import { ReviewForm } from './review-form';

const HINT = 'Do not write personal or health data.';

describe('ReviewForm', () => {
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
});
