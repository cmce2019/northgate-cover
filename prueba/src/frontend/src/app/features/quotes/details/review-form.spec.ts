import { TestBed } from '@angular/core/testing';
import type { ApiError } from '../../../core/errors/api-error';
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

  it('S29_AC3_focuses_a_rejected_comment_and_scrolls_to_its_label_hint_and_error', async () => {
    const fixture = TestBed.createComponent(ReviewForm);
    const page = fixture.nativeElement as HTMLElement;
    document.body.append(page);
    fixture.detectChanges();
    const scrolled: Element[] = [];
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      top: -100,
      bottom: -60,
      height: 40,
    } as DOMRect);
    // jsdom has no scrollIntoView.
    HTMLElement.prototype.scrollIntoView = function () {
      scrolled.push(this);
    };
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
    vi.restoreAllMocks();
    delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
    page.remove();
  });
});
