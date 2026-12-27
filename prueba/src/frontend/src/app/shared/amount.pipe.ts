import { Pipe, type PipeTransform } from '@angular/core';

/**
 * Works on the text: a JavaScript number would round large amounts. The part before the point must be digits only, as in
 * an amount of the API without its sign.
 */
export function groupThousands(amount: string): string {
  const [whole, ...decimals] = amount.split('.');
  // One pass over digits only: a look ahead to the end from every digit blocks the page on a long one.
  const first = whole.length % 3 || 3;
  return [whole.slice(0, first) + whole.slice(first).replace(/\d{3}/g, ',$&'), ...decimals].join(
    '.',
  );
}

export function formatAmount(amount: string): string {
  const negative = amount.startsWith('-');
  return `${negative ? '-' : ''}€${groupThousands(negative ? amount.slice(1) : amount)}`;
}

@Pipe({ name: 'amount' })
export class AmountPipe implements PipeTransform {
  transform(amount: string): string {
    return formatAmount(amount);
  }
}
