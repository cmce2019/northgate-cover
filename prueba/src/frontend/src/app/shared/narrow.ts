import { afterNextRender, DestroyRef, Directive, ElementRef, inject, signal } from '@angular/core';

/** The only place that decides when a list or table has the layout of a phone. */
const NARROW_BELOW_REM = 37.5;

/** A box without a width is not measured, for example while it is hidden, and counts as wide. */
export function isNarrow(width: number, fontSize: number): boolean {
  return width > 0 && width < NARROW_BELOW_REM * fontSize;
}

export interface BoxSize {
  narrow: boolean;
  fontSize: number;
}

/**
 * On an empty element of its own, as wide as a box and 1 rem high: it says whether the box is narrow, and tells of a
 * new width or size of the text. Never on the box itself or on a table: their height changes with the answer, and a
 * size that changes again inside a `ResizeObserver` writes an error in the console.
 */
@Directive({
  selector: '[appNarrowRuler]',
  exportAs: 'appNarrowRuler',
  host: {
    'aria-hidden': 'true',
    style: 'position: absolute; width: 100%; height: 1rem; visibility: hidden',
  },
})
export class NarrowRuler {
  /** Of the box, never of the window or the device. Unknown until it is drawn. */
  readonly size = signal<BoxSize | undefined>(undefined, {
    equal: (one, other) => one?.narrow === other?.narrow && one?.fontSize === other?.fontSize,
  });

  constructor() {
    const ruler = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const measure = () => {
      const fontSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      this.size.set({ narrow: isNarrow(ruler.clientWidth, fontSize), fontSize });
    };
    const observer = new ResizeObserver(measure);
    afterNextRender(() => {
      measure();
      observer.observe(ruler);
    });
    inject(DestroyRef).onDestroy(() => observer.disconnect());
  }
}
