import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { AmountField, plainAmount } from '../../../src/frontend/src/app/shared/amount-field';

@Component({
  imports: [AmountField, ReactiveFormsModule],
  template: `<input appAmountField [formControl]="amount" /><input class="other" />`,
})
class Host {
  readonly amount = new FormControl('', { nonNullable: true });
}

/** The field on a page, with what a person and the browser do with it. */
function open() {
  const fixture = TestBed.createComponent(Host);
  fixture.detectChanges();
  const [field, other] = Array.from<HTMLInputElement>(
    fixture.nativeElement.querySelectorAll('input'),
  );
  const send = (name: string, target: EventTarget = field) =>
    target.dispatchEvent(new Event(name, { bubbles: true }));
  const mouse = (name: string, target: EventTarget, init: MouseEventInit = {}) =>
    target.dispatchEvent(new MouseEvent(name, { bubbles: true, cancelable: true, ...init }));
  /** The focus event and what the field does right after it. */
  const settle = () => Promise.resolve();
  return {
    control: fixture.componentInstance.amount,
    field,
    settle,
    focus: async () => {
      field.focus();
      await settle();
    },
    leave: () => other.focus(),
    type: (text: string) => {
      field.value = text;
      send('input');
    },
    send,
    down: (init?: MouseEventInit) => mouse('mousedown', field, init),
    up: () => mouse('mouseup', document),
    selection: () => [field.selectionStart, field.selectionEnd],
  };
}

describe('plainAmount', () => {
  it.each([
    ['600000', '600000.00'],
    ['600000.5', '600000.50'],
    ['600000.05', '600000.05'],
    ['0', '0.00'],
    ['0.5', '0.50'],
    ['12312312312', '12312312312.00'],
    ['9007199254740993.01', '9007199254740993.01'],
    ['600,000', '600000.00'],
    ['1,234,567.8', '1234567.80'],
    ['€600000', '600000.00'],
    ['€ 600,000.00', '600000.00'],
    ['600,000.00€', '600000.00'],
    ['600,000.00 €', '600000.00'],
    ['  600000 ', '600000.00'],
    ['\u00a0€\u00a0600,000.00\u202f', '600000.00'],
  ])('S39_AC3_takes_%j_as_%s', (text, amount) => {
    expect(plainAmount(text)).toBe(amount);
  });

  it.each([
    '',
    '600.000,00',
    '600000,00',
    '600 000',
    '60,0000',
    '6000,000',
    '1,23',
    '1,23,456',
    '600,000,00',
    ',600',
    '10.000',
    ' 10.000 ',
    '600000.123',
    '-600000',
    '600000.',
    '.5',
    '1e6',
    '€',
    '€€600000',
    '€600,000.00 €',
    '0600000',
    '00',
    '0,600',
  ])('S39_AC4_never_corrects_%j', (text) => {
    expect(plainAmount('600,000')).toBe('600000.00');
    expect(plainAmount(text)).toBe(text);
  });
});

describe('AmountField', () => {
  it('S39_AC2_gives_the_form_the_plain_amount_while_the_text_stays_as_typed', async () => {
    const page = open();
    await page.focus();
    page.type('€600,000');

    expect(page.field.value).toBe('€600,000');
    expect(page.control.value).toBe('600000.00');

    page.type('600.000,00');
    expect(page.control.value).toBe('600.000,00');
  });

  it('S39_AC2_shows_separators_and_two_decimals_on_leaving_and_marks_the_field_as_touched', async () => {
    const page = open();
    await page.focus();
    page.type('600000.5');
    expect(page.control.touched).toBe(false);
    page.leave();

    expect(page.field.value).toBe('600,000.50');
    expect(page.control.touched).toBe(true);
  });

  it.each(['600.000,00', ' 10.000 ', '0600000'])(
    'S39_AC4_leaves_%j_in_the_field_on_leaving_and_returning',
    async (text) => {
      const page = open();
      await page.focus();
      page.type('600000');
      page.leave();
      expect(page.field.value).toBe('600,000.00');

      await page.focus();
      page.type(text);
      page.leave();
      expect(page.field.value).toBe(text);
      await page.focus();
      expect(page.field.value).toBe(text);
    },
  );

  it('S39_AC2_keeps_the_text_when_only_the_window_loses_the_focus', async () => {
    const page = open();
    await page.focus();
    page.type('600000');
    page.send('blur');

    expect(page.field.value).toBe('600000');
    page.leave();
    expect(page.field.value).toBe('600,000.00');
  });

  it('S39_AC2_does_not_remove_commas_that_the_person_typed', async () => {
    const page = open();
    await page.focus();
    page.type('600,000');
    page.send('focus');
    await page.settle();
    expect(page.field.value).toBe('600,000');

    // The opposite: the commas of the page go away.
    page.leave();
    await page.focus();
    expect(page.field.value).toBe('600000.00');
  });

  it('S39_AC3_formats_an_amount_that_the_browser_fills_without_the_focus', () => {
    const page = open();
    page.type('600000');

    expect(page.field.value).toBe('600,000.00');
    expect(page.control.value).toBe('600000.00');
  });

  // 1,234,567.89 has a comma after the first digit and after the fourth.
  it.each([
    [0, 0],
    [1, 1],
    [2, 1],
    [5, 4],
    [7, 5],
    [11, 9],
    [12, 10],
  ])('S39_AC6_moves_a_cursor_at_%i_to_%i_on_returning', async (shown, plain) => {
    const page = open();
    page.type('1234567.89');
    page.field.focus();
    page.field.setSelectionRange(shown, shown);
    await page.settle();

    expect(page.field.value).toBe('1234567.89');
    expect(page.selection()).toEqual([plain, plain]);
  });

  it('S39_AC6_keeps_the_same_digits_selected_and_the_direction', async () => {
    const page = open();
    page.type('1234567.89');
    page.field.focus();
    page.field.setSelectionRange(3, 10, 'backward');
    await page.settle();

    expect(page.selection()).toEqual([2, 8]);
    expect(page.field.selectionDirection).toBe('backward');
  });

  it('S39_AC6_changes_the_text_only_when_the_mouse_button_is_released', async () => {
    const page = open();
    page.type('600000');
    page.down();
    await page.focus();
    expect(page.field.value).toBe('600,000.00');

    page.field.setSelectionRange(5, 5);
    page.up();
    expect(page.field.value).toBe('600000.00');
    expect(page.selection()).toEqual([4, 4]);
  });

  it('S39_AC6_keeps_what_was_typed_while_the_mouse_button_was_down', async () => {
    const page = open();
    await page.focus();
    page.type('600000');
    page.leave();
    page.down();
    await page.focus();
    page.type('700,000.00');
    page.up();

    expect(page.field.value).toBe('700,000.00');
    expect(page.control.value).toBe('700000.00');
  });

  it.each([
    ['the right button', { button: 2 }],
    ['Ctrl and the main button', { ctrlKey: true }],
  ])('S39_AC6_does_not_wait_for_a_release_after_%s', async (_, init) => {
    const page = open();
    page.type('600000');
    page.down(init);
    await page.focus();

    expect(page.field.value).toBe('600000.00');
  });

  it('S39_AC6_forgets_a_press_without_release_on_leaving', async () => {
    const page = open();
    page.type('600000');
    page.down();
    await page.focus();
    page.leave();
    await page.focus();

    expect(page.field.value).toBe('600000.00');
  });

  it('S39_AC5_shows_a_value_of_the_form_with_its_format_or_plain_with_the_focus', async () => {
    const page = open();
    page.control.setValue('600000.00');
    expect(page.field.value).toBe('600,000.00');
    await page.focus();
    expect(page.field.value).toBe('600000.00');

    page.control.setValue('700000.00');
    expect(page.field.value).toBe('700000.00');
    page.control.reset();
    expect(page.field.value).toBe('');
  });

  it('S39_AC5_reports_no_new_value_on_leaving_or_returning_so_an_error_stays', async () => {
    const page = open();
    await page.focus();
    page.type('9999.99');
    page.control.setErrors({ api: 'Too low.' });
    page.leave();
    expect(page.field.value).toBe('9,999.99');
    await page.focus();

    expect(page.control.errors).toEqual({ api: 'Too low.' });
    // The opposite: typing removes it.
    page.type('99999.99');
    expect(page.control.errors).toBeNull();
  });

  it('S39_AC1_cannot_be_typed_in_while_the_form_disables_it', () => {
    const page = open();
    page.control.disable();
    expect(page.field.disabled).toBe(true);
    page.control.enable();
    expect(page.field.disabled).toBe(false);
  });
});
