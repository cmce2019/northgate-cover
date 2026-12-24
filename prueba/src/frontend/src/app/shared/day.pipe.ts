import { Pipe, type PipeTransform } from '@angular/core';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `2027-01-05` as `5 Jan 2027`. Without a `Date`, so the time zone of the browser changes nothing. */
export function formatDay(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

@Pipe({ name: 'day' })
export class DayPipe implements PipeTransform {
  transform(date: string): string {
    return formatDay(date);
  }
}
