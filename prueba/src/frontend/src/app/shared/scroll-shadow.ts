import { afterNextRender, DestroyRef, Directive, ElementRef, inject, signal } from '@angular/core';

/**
 * Around a box that scrolls sideways: marks each edge that has more to see, however little, so that a shadow is drawn
 * there over the content. The frame does not scroll, so the shadow stays at the edge.
 */
@Directive({ selector: '[appScrollShadow]', exportAs: 'appScrollShadow' })
export class ScrollShadow {
  /** Whether the box has more to the side than it shows, wherever it is scrolled to. */
  readonly overflows = signal(false);

  constructor() {
    const frame = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const mark = () => {
      const box = frame.firstElementChild;
      if (box) {
        // Set here and not by a binding, which would be a frame late: the shadow moves with the table.
        // A part of a pixel is left over at the end with some sizes of the text.
        frame.classList.toggle('more-before', box.scrollLeft > 1);
        frame.classList.toggle(
          'more-after',
          box.scrollWidth - box.clientWidth - box.scrollLeft > 1,
        );
        this.overflows.set(box.scrollWidth - box.clientWidth > 1);
      }
    };
    // A scroll event does not come up to the frame by itself.
    frame.addEventListener('scroll', mark, { capture: true });
    // Called once when it starts to observe, and again when the box or its content changes its size.
    const observer = new ResizeObserver(mark);
    afterNextRender(() => {
      const box = frame.firstElementChild;
      for (const element of [box, box?.firstElementChild]) {
        if (element) {
          observer.observe(element);
        }
      }
    });
    inject(DestroyRef).onDestroy(() => {
      observer.disconnect();
      frame.removeEventListener('scroll', mark, { capture: true });
    });
  }
}
