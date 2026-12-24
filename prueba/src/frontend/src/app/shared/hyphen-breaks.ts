import { Directive, effect, ElementRef, inject, input } from '@angular/core';

/** After a hyphen that ends a letter or a digit, never after the minus of an amount. */
const AFTER_HYPHEN = /(?<=[\p{L}\p{N}]-)/u;

/**
 * Shows a text whose lines may end after its hyphens. Firefox does not end one between a hyphen and a digit, so the ID
 * of a quote would keep its column too wide. The text itself stays the same: only a `wbr` goes between its parts.
 */
@Directive({ selector: '[appHyphenBreaks]' })
export class HyphenBreaks {
  readonly appHyphenBreaks = input.required<string>();

  constructor() {
    const element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    effect(() => {
      const parts = this.appHyphenBreaks().split(AFTER_HYPHEN);
      element.replaceChildren(
        ...parts.flatMap((part, index) => (index ? [document.createElement('wbr'), part] : [part])),
      );
    });
  }
}
