import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ScrollShadow } from './scroll-shadow';

@Component({
  imports: [ScrollShadow],
  template: '<div appScrollShadow><div class="box"><table></table></div></div>',
})
class Host {}

describe('ScrollShadow', () => {
  async function render(content: number, scrolled: number) {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const frame = (fixture.nativeElement as HTMLElement).firstElementChild as HTMLElement;
    const box = frame.firstElementChild as HTMLElement;
    Object.defineProperties(box, {
      clientWidth: { value: 300 },
      scrollWidth: { value: content },
      scrollLeft: { value: scrolled },
    });
    box.dispatchEvent(new Event('scroll'));
    await fixture.whenStable();
    return [frame.classList.contains('more-before'), frame.classList.contains('more-after')];
  }

  it('S18_AC4_marks_the_end_when_only_a_few_pixels_are_hidden', async () => {
    expect(await render(304, 0)).toEqual([false, true]);
  });

  it('S18_AC4_marks_the_start_once_scrolled_to_the_end', async () => {
    expect(await render(304, 4)).toEqual([true, false]);
  });

  it('S18_AC4_marks_nothing_when_the_content_fits', async () => {
    // A part of a pixel is left over with some sizes of the text.
    expect(await render(301, 0)).toEqual([false, false]);
  });
});
