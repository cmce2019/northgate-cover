import { Pipe, type PipeTransform } from '@angular/core';

/** Works on the text: a JavaScript number would round large amounts. */
export function groupThousands(amount: string): string {
  const [whole, ...decimals] = amount.split('.');
  return [whole.replace(/\B(?=(\d{3})+$)/g, ','), ...decimals].join('.');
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
