import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ScrollShadow } from '../../../src/frontend/src/app/shared/scroll-shadow';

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

  // Each pair is the mark at the start and the one at the end.
  it.each([
    ['the_end', 304, 0, [false, true]],
    ['the_start', 304, 4, [true, false]],
    // A part of a pixel is left over with some sizes of the text.
    ['none', 301, 0, [false, false]],
  ])('S18_AC4_marks_the_hidden_side_%s', async (_side, content, scrolled, marks) => {
    // It does mark: without this, a case with no mark would pass with nothing that marks.
    expect(await render(600, 100)).toEqual([true, true]);

    expect(await render(content, scrolled)).toEqual(marks);
  });
});
