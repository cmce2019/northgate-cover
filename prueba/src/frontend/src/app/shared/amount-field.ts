import { Directive, ElementRef, forwardRef, inject } from '@angular/core';
import { type ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { groupThousands } from './amount.pipe';

/** Digits, or exact groups of three, that do not start with a zero, and at most two decimals. */
const NUMBER = String.raw`(0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)(?:\.(\d{1,2}))?`;
/** One euro sign at most, before or after. */
const AMOUNT = new RegExp(String.raw`^(?:(?:€\s*)?${NUMBER}|${NUMBER}\s*€)$`);

/** The digits and two decimals of a text that is clearly an amount. */
function amountOf(text: string): string | undefined {
  const found = AMOUNT.exec(text.trim());
  if (!found) {
    return undefined;
  }
  const whole = found[1] ?? found[3];
  const decimals = found[2] ?? found[4] ?? '';
  return `${whole.replaceAll(',', '')}.${decimals.padEnd(2, '0')}`;
}

/** Any other text comes back unchanged: the API checks it. */
export function plainAmount(text: string): string {
  return amountOf(text) ?? text;
}

/**
 * The value of the form is the plain amount, or the text as typed. What the field shows is only a view of it: with
 * separators while somewhere else, and only digits to change them.
 */
@Directive({
  selector: 'input[appAmountField]',
  providers: [
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => AmountField), multi: true },
  ],
  host: {
    '(input)': 'typed()',
    '(focus)': 'returned()',
    '(blur)': 'left()',
    '(mousedown)': 'press($event)',
    '(document:mouseup)': 'release()',
  },
})
export class AmountField implements ControlValueAccessor {
  private readonly input = inject<ElementRef<HTMLInputElement>>(ElementRef).nativeElement;
  /** The text with separators that this class wrote, until something is typed. */
  private formatted: string | undefined;
  /** The mouse button that gave the focus is still down. */
  private pressed = false;
  private changed: (value: string) => void = () => {};
  private touched: () => void = () => {};

  writeValue(value: string | null): void {
    this.input.value = value ?? '';
    this.formatted = undefined;
    if (!this.focused()) {
      this.showFormat();
    }
  }

  registerOnChange(changed: (value: string) => void): void {
    this.changed = changed;
  }

  registerOnTouched(touched: () => void): void {
    this.touched = touched;
  }

  setDisabledState(disabled: boolean): void {
    this.input.disabled = disabled;
  }

  protected typed(): void {
    this.formatted = undefined;
    this.changed(plainAmount(this.input.value));
    // Without the focus, the browser filled the field.
    if (!this.focused()) {
      this.showFormat();
    }
  }

  protected left(): void {
    this.touched();
    // Still the active element: only the window lost the focus.
    if (!this.focused()) {
      this.pressed = false;
      this.showFormat();
    }
  }

  protected press({ button, ctrlKey }: MouseEvent): void {
    // With the right button or Ctrl a menu opens, which may take the release.
    if (button === 0 && !ctrlKey) {
      this.pressed = true;
    }
  }

  protected returned(): void {
    // Later: the browser applies a selection of the whole text only after this event.
    queueMicrotask(() => {
      if (!this.pressed) {
        this.showDigits();
      }
    });
  }

  /** The browser has placed the cursor by now, and the text no longer moves under the pointer. */
  protected release(): void {
    if (this.pressed) {
      this.pressed = false;
      this.showDigits();
    }
  }

  private focused(): boolean {
    return this.input.ownerDocument.activeElement === this.input;
  }

  private showFormat(): void {
    const amount = amountOf(this.input.value);
    if (amount !== undefined) {
      this.formatted = groupThousands(amount);
      this.input.value = this.formatted;
    }
  }

  /** Without the separators of this class, with the cursor and the selection at the same digits. */
  private showDigits(): void {
    const shown = this.formatted;
    if (shown === undefined || !this.focused()) {
      return;
    }
    const { selectionStart, selectionEnd, selectionDirection } = this.input;
    const place = (at: number) => at - (shown.slice(0, at).split(',').length - 1);
    this.input.value = shown.replaceAll(',', '');
    this.input.setSelectionRange(
      place(selectionStart ?? 0),
      place(selectionEnd ?? 0),
      selectionDirection ?? undefined,
    );
    this.formatted = undefined;
  }
}
